const { app, BrowserWindow, dialog, ipcMain, session } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { io } = require('socket.io-client');

function findCloudflaredExecutable() {
  const candidates = [
    'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
    'C:\\Program Files\\cloudflared\\cloudflared.exe',
    process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', 'cloudflared.exe')
      : null,
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return 'cloudflared';
}

let mainWindow = null;
let serverHandle = null;
let activeServerPort = 4000;
let activeVlcSession = null;
let activeTunnelProc = null;
let activeTunnelUrl = null;

function getLanUrls(port) {
  const urls = [];
  const ifaces = os.networkInterfaces();
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family === 'IPv4' && !info.internal) {
        urls.push(`http://${info.address}:${port}`);
      }
    }
  }
  return urls;
}

async function startEmbeddedServer() {
  const dataDir = app.getPath('userData');
  process.env.DB_PATH = path.join(dataDir, 'together.db');

  const serverAppUrl = pathToFileURL(path.resolve(__dirname, '../../server/src/app.js')).href;
  const { createTogetherApp } = await import(serverAppUrl);
  const { server, io: socketIo } = createTogetherApp({ dbPath: process.env.DB_PATH });

  const listenOnPort = (port) =>
    new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '0.0.0.0', () => {
        server.off('error', reject);
        resolve(server.address().port);
      });
    });

  try {
    activeServerPort = await listenOnPort(Number(process.env.PORT || 4000));
  } catch {
    activeServerPort = await listenOnPort(0);
  }

  serverHandle = { server, socketIo };
}

async function stopActiveVlcSync() {
  if (!activeVlcSession) return;
  try {
    activeVlcSession.engine?.stop();
    activeVlcSession.socket?.close();
    if (activeVlcSession.proc && !activeVlcSession.proc.killed) {
      activeVlcSession.proc.kill();
    }
  } catch {
    // Ignore cleanup errors
  }
  activeVlcSession = null;
}

function stopTunnel() {
  if (activeTunnelProc && !activeTunnelProc.killed) {
    try {
      activeTunnelProc.kill();
    } catch {
      // Ignore
    }
  }
  activeTunnelProc = null;
  activeTunnelUrl = null;
}

async function waitForVlcHttp(vlcClient, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await vlcClient.getStatus();
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  throw new Error('Timed out waiting for local VLC HTTP interface.');
}

async function ensureVlcConnected({ pairingCode, serverUrl }) {
  if (activeVlcSession?.vlcClient && activeVlcSession?.socket?.connected) {
    return activeVlcSession;
  }
  await stopActiveVlcSync();
  const targetServer = (serverUrl || `http://localhost:${activeServerPort}`).replace(/\/+$/, '');
  const deviceName = `${os.hostname()} VLC`;

  const exchangeRes = await fetch(`${targetServer}/api/vlc/pair/exchange`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pairingCode, deviceName }),
  });
  const exchangeData = await exchangeRes.json().catch(() => ({}));
  if (!exchangeRes.ok) {
    throw new Error(exchangeData.error || 'VLC pairing failed.');
  }

  const launcherUrl = pathToFileURL(path.resolve(__dirname, '../../vlc-bridge/src/launcher.js')).href;
  const clientUrl = pathToFileURL(path.resolve(__dirname, '../../vlc-bridge/src/vlcClient.js')).href;
  const engineUrl = pathToFileURL(path.resolve(__dirname, '../../vlc-bridge/src/syncEngine.js')).href;

  const [{ launchLocalVlc }, { createVlcHttpClient }, { createVlcSyncEngine }] = await Promise.all([
    import(launcherUrl),
    import(clientUrl),
    import(engineUrl),
  ]);

  const launched = await launchLocalVlc({ preferredPort: 48910 });
  const vlcClient = createVlcHttpClient({
    host: '127.0.0.1',
    port: launched.port,
    password: launched.password,
  });

  await waitForVlcHttp(vlcClient);

  const bridgeSocket = io(targetServer, {
    auth: { bridgeToken: exchangeData.bridgeToken },
    transports: ['websocket', 'polling'],
  });

  const engine = createVlcSyncEngine({
    vlcClient,
    socket: bridgeSocket,
    deviceId: exchangeData.deviceId,
  });

  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('VLC bridge connection timed out.')), 8000);
    bridgeSocket.once('connect', () => {
      clearTimeout(t);
      engine.start();
      resolve();
    });
    bridgeSocket.once('connect_error', (err) => {
      clearTimeout(t);
      reject(err);
    });
  });

  bridgeSocket.on('disconnect', (reason) => {
    engine.stop();
    if (reason === 'io server disconnect') {
      void stopActiveVlcSync();
    }
  });

  launched.proc.on('exit', () => {
    void stopActiveVlcSync();
  });

  activeVlcSession = { proc: launched.proc, socket: bridgeSocket, engine, vlcClient };
  return activeVlcSession;
}

function registerIpcHandlers() {
  ipcMain.handle('desktop:info', async () => ({
    localUrl: `http://localhost:${activeServerPort}`,
    lanUrls: getLanUrls(activeServerPort),
    longDistanceUrl: activeTunnelUrl,
  }));

  ipcMain.handle('desktop:stop-tunnel', async () => {
    stopTunnel();
    return { ok: true };
  });

  ipcMain.handle('desktop:start-tunnel', async () => {
    if (activeTunnelUrl && activeTunnelProc && !activeTunnelProc.killed) {
      return { ok: true, url: activeTunnelUrl };
    }
    stopTunnel();

    return new Promise((resolve) => {
      let settled = false;
      const cfExe = findCloudflaredExecutable();
      const proc = spawn(cfExe, ['tunnel', '--url', `http://localhost:${activeServerPort}`], {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      activeTunnelProc = proc;

      const checkOutput = (chunk) => {
        const text = chunk.toString();
        const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
        if (match && !settled) {
          settled = true;
          activeTunnelUrl = match[0];
          resolve({ ok: true, url: activeTunnelUrl });
        }
      };

      proc.stdout.on('data', checkOutput);
      proc.stderr.on('data', checkOutput);
      proc.on('error', () => {
        if (!settled) {
          settled = true;
          stopTunnel();
          resolve({
            ok: false,
            needsCloudflared: true,
            error: 'Cloudflare Tunnel (cloudflared) is not installed on this PC yet.',
          });
        }
      });
      proc.on('exit', () => {
        if (!settled) {
          settled = true;
          stopTunnel();
          resolve({ ok: false, error: 'Long-distance tunnel exited unexpectedly.' });
        }
      });

      setTimeout(() => {
        if (!settled) {
          settled = true;
          stopTunnel();
          resolve({ ok: false, error: 'Timed out creating long-distance link.' });
        }
      }, 20000);
    });
  });

  ipcMain.handle('vlc:stop-sync', async () => {
    await stopActiveVlcSync();
    return { ok: true };
  });

  ipcMain.handle('vlc:start-sync', async (_event, opts) => {
    try {
      await ensureVlcConnected(opts || {});
      return { ok: true };
    } catch (err) {
      await stopActiveVlcSync();
      return { ok: false, error: err?.message || 'Failed to launch VLC Sync.' };
    }
  });

  ipcMain.handle('vlc:pick-and-play', async (_event, opts) => {
    try {
      const picked = await dialog.showOpenDialog(mainWindow, {
        title: 'Choose a movie to watch together in VLC',
        properties: ['openFile'],
        filters: [
          { name: 'Movies & Videos', extensions: ['mp4', 'mkv', 'avi', 'mov', 'webm', 'm4v', 'flv'] },
        ],
      });
      if (picked.canceled || !picked.filePaths?.[0]) {
        return { ok: false, canceled: true };
      }

      const filePath = picked.filePaths[0];
      const sessionObj = await ensureVlcConnected(opts || {});
      await sessionObj.vlcClient.playFile(pathToFileURL(filePath).href);
      return { ok: true, fileName: path.basename(filePath) };
    } catch (err) {
      return { ok: false, error: err?.message || 'Could not open movie in VLC.' };
    }
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1240,
    height: 820,
    minWidth: 420,
    minHeight: 620,
    title: 'TOGETHER — Even miles apart, together on one screen',
    backgroundColor: '#070311',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadURL(`http://localhost:${activeServerPort}`);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback, details) => {
    if (permission === 'media') {
      const types = details?.mediaTypes || [];
      if (types.includes('video')) {
        callback(false);
        return;
      }
      callback(true);
      return;
    }
    if (permission === 'notifications' || permission === 'fullscreen') {
      callback(true);
      return;
    }
    callback(false);
  });

  await startEmbeddedServer();
  registerIpcHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', async () => {
  stopTunnel();
  await stopActiveVlcSync();
  if (serverHandle) {
    serverHandle.socketIo.close();
    serverHandle.server.close();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
