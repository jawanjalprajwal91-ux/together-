import os from 'node:os';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { io } from 'socket.io-client';
import { launchLocalVlc } from './launcher.js';
import { createVlcSyncEngine } from './syncEngine.js';
import { createVlcHttpClient } from './vlcClient.js';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      args[key] = true;
    } else {
      args[key] = next;
      i += 1;
    }
  }
  return args;
}

async function promptMissingValues(args) {
  const rl = readline.createInterface({ input, output });
  try {
    const serverUrl =
      typeof args.server === 'string'
        ? args.server
        : (await rl.question('TOGETHER Server URL [http://localhost:4000]: ')).trim() ||
          'http://localhost:4000';

    let pairingCode = typeof args.pair === 'string' ? args.pair.trim() : '';
    while (!pairingCode) {
      pairingCode = (await rl.question('Enter VLC Pairing Code (from TOGETHER -> VLC Sync): ')).trim();
    }

    return {
      serverUrl: serverUrl.replace(/\/+$/, ''),
      pairingCode: pairingCode.toUpperCase(),
    };
  } finally {
    rl.close();
  }
}

async function waitForVlcHttp(vlcClient, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await vlcClient.getStatus();
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 350));
    }
  }
  throw new Error('Timed out waiting for local VLC HTTP interface to respond on 127.0.0.1.');
}

async function main() {
  console.log('');
  console.log('==============================================');
  console.log('   TOGETHER — Windows VLC Sync Bridge');
  console.log('   Even miles apart, together on one screen.');
  console.log('==============================================');
  console.log('');

  const args = parseArgs(process.argv.slice(2));
  const { serverUrl, pairingCode } =
    typeof args.pair === 'string'
      ? {
          serverUrl: (typeof args.server === 'string' ? args.server : 'http://localhost:4000').replace(/\/+$/, ''),
          pairingCode: args.pair.trim().toUpperCase(),
        }
      : await promptMissingValues(args);

  const deviceName = typeof args.device === 'string' ? args.device : `${os.hostname()} VLC`;

  console.log(`Pairing with ${serverUrl}...`);
  const exchangeRes = await fetch(`${serverUrl}/api/vlc/pair/exchange`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pairingCode, deviceName }),
  });

  const exchangeData = await exchangeRes.json().catch(() => ({}));
  if (!exchangeRes.ok) {
    throw new Error(exchangeData.error || `Pairing failed (HTTP ${exchangeRes.status})`);
  }

  console.log(`Paired as ${exchangeData.user.name} (${deviceName}).`);

  let vlcPort = Number(args['vlc-port'] || 0);
  let vlcPass = typeof args['vlc-pass'] === 'string' ? args['vlc-pass'] : '';
  let spawnedVlc = null;

  if (!args['no-launch']) {
    console.log('Launching Windows VLC with localhost-only HTTP control (127.0.0.1)...');
    const launched = await launchLocalVlc({ preferredPort: vlcPort || 48910 });
    vlcPort = launched.port;
    vlcPass = launched.password;
    spawnedVlc = launched.proc;
    console.log(`VLC started (${launched.exePath}) on 127.0.0.1:${vlcPort} (private loopback).`);
  } else if (!vlcPort || !vlcPass) {
    throw new Error('When using --no-launch, provide both --vlc-port and --vlc-pass.');
  }

  const vlcClient = createVlcHttpClient({
    host: '127.0.0.1',
    port: vlcPort,
    password: vlcPass,
  });

  await waitForVlcHttp(vlcClient);
  console.log('Local VLC interface ready! Open your movie inside VLC now.');

  const socket = io(serverUrl, {
    auth: { bridgeToken: exchangeData.bridgeToken },
    transports: ['websocket', 'polling'],
  });

  const engine = createVlcSyncEngine({
    vlcClient,
    socket,
    deviceId: exchangeData.deviceId,
    onLog: (msg) => console.log(`[VLC-Sync] ${msg}`),
  });

  socket.on('connect', () => {
    console.log('Connected to TOGETHER private watch room!');
    engine.start();
  });

  socket.on('disconnect', (reason) => {
    console.log(`Disconnected from TOGETHER server (${reason}).`);
    engine.stop();
    if (reason === 'io server disconnect') {
      console.log('Bridge session was closed from the room.');
      process.exit(0);
    }
  });

  socket.on('connect_error', (err) => {
    console.error(`Connection error: ${err.message}`);
  });

  const shutdown = () => {
    console.log('\nClosing VLC Sync Bridge...');
    engine.stop();
    socket.close();
    if (spawnedVlc && !spawnedVlc.killed) {
      try {
        spawnedVlc.kill();
      } catch {
        // Ignore if user already closed VLC
      }
    }
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error(`\nError: ${err.message}`);
  process.exit(1);
});
