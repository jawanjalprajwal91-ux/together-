import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';

const DEFAULT_VLC_PATHS = [
  process.env.VLC_PATH,
  'C:\\Program Files\\VideoLAN\\VLC\\vlc.exe',
  'C:\\Program Files (x86)\\VideoLAN\\VLC\\vlc.exe',
  process.env.LOCALAPPDATA ? `${process.env.LOCALAPPDATA}\\Programs\\VideoLAN\\VLC\\vlc.exe` : null,
].filter(Boolean);

export function findWindowsVlcExecutable() {
  for (const candidate of DEFAULT_VLC_PATHS) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function findFreeLoopbackPort(preferredPort = 48910) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', () => {
      // Fallback to OS-assigned ephemeral loopback port
      const fallback = net.createServer();
      fallback.unref();
      fallback.on('error', reject);
      fallback.listen(0, '127.0.0.1', () => {
        const addr = fallback.address();
        fallback.close(() => resolve(addr.port));
      });
    });
    server.listen(preferredPort, '127.0.0.1', () => {
      const addr = server.address();
      server.close(() => resolve(addr.port));
    });
  });
}

export async function launchLocalVlc({ preferredPort = 48910 } = {}) {
  const exePath = findWindowsVlcExecutable();
  if (!exePath) {
    throw new Error(
      'VLC Media Player was not found in Program Files. Install VLC or pass --vlc-port / --vlc-pass to connect manually.'
    );
  }

  const port = await findFreeLoopbackPort(preferredPort);
  const password = crypto.randomBytes(12).toString('hex');

  const args = [
    '--extraintf=http',
    '--http-host=127.0.0.1',
    `--http-port=${port}`,
    `--http-password=${password}`,
    '--no-video-title-show',
  ];

  const proc = spawn(exePath, args, {
    detached: false,
    stdio: 'ignore',
    windowsHide: false,
  });

  return { proc, port, password, exePath };
}
