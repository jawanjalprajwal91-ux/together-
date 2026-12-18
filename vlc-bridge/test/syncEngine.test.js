import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { io as ioc } from 'socket.io-client';
import { createTogetherApp } from '../../server/src/app.js';
import { findFreeLoopbackPort, findWindowsVlcExecutable } from '../src/launcher.js';
import { createVlcSyncEngine } from '../src/syncEngine.js';
import { createVlcHttpClient } from '../src/vlcClient.js';

test('VLC Sync Engine: Loop Prevention & Intelligent Drift Threshold', async () => {
  const emitted = [];
  const calls = [];
  let fakeState = { state: 'paused', positionSec: 10, durationSec: 600, rate: 1, mediaTitle: 'Movie.mp4' };

  const fakeVlc = {
    async getStatus() {
      return { ...fakeState };
    },
    async forceResume() {
      calls.push('forceResume');
      fakeState.state = 'playing';
      return { ...fakeState };
    },
    async forcePause() {
      calls.push('forcePause');
      fakeState.state = 'paused';
      return { ...fakeState };
    },
    async seekTo(sec) {
      calls.push(`seekTo:${Math.round(sec)}`);
      fakeState.positionSec = Math.round(sec);
      return { ...fakeState };
    },
  };

  const listeners = new Map();
  const fakeSocket = {
    emit(ev, data) {
      emitted.push({ ev, data });
    },
    on(ev, fn) {
      listeners.set(ev, fn);
    },
    off(ev) {
      listeners.delete(ev);
    },
  };

  const engine = createVlcSyncEngine({
    vlcClient: fakeVlc,
    socket: fakeSocket,
    deviceId: 'dev-1',
    suppressMs: 600,
    heartbeatDriftThresholdSec: 2.0,
  });

  // Initial poll captures baseline
  await engine.pollOnce();
  emitted.length = 0;

  // Remote PLAY at 50s -> should seek & resume, and suppress local echo!
  await engine.applyRemoteSync({
    originDeviceId: 'dev-2',
    action: 'play',
    state: 'playing',
    positionSec: 50,
    serverTimestamp: Date.now(),
  });

  assert.ok(calls.includes('seekTo:50'));
  assert.ok(calls.includes('forceResume'));

  // Poll immediately during suppress window -> must NOT bounce a local event back!
  await engine.pollOnce();
  assert.equal(emitted.length, 0);

  // Small drift (1.0s) on heartbeat -> ignored without stutter-seeking
  calls.length = 0;
  await engine.applyRemoteSync({
    originDeviceId: 'dev-2',
    action: 'heartbeat',
    state: 'playing',
    positionSec: 51,
    serverTimestamp: Date.now(),
  });
  assert.equal(calls.filter((c) => c.startsWith('seekTo')).length, 0);

  // Large drift (6.0s) on heartbeat -> auto-corrects via seekTo
  await engine.applyRemoteSync({
    originDeviceId: 'dev-2',
    action: 'heartbeat',
    state: 'playing',
    positionSec: 56,
    serverTimestamp: Date.now(),
  });
  assert.ok(calls.includes('seekTo:56'));
});

test('Real Windows VLC End-to-End Two-Instance Sync (Play, Pause, Seek)', async (t) => {
  const vlcExe = findWindowsVlcExecutable();
  if (!vlcExe) {
    t.skip('Windows VLC not installed');
    return;
  }

  // Generate a tiny 20-second silent test MP4 using installed FFmpeg
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'together-vlc-test-'));
  const sampleMp4 = path.join(tmpDir, 'sync-test.mp4');
  try {
    execFileSync(
      'ffmpeg',
      ['-y', '-f', 'lavfi', '-i', 'color=c=purple:s=320x240:d=20', '-pix_fmt', 'yuv420p', sampleMp4],
      { stdio: 'ignore' }
    );
  } catch {
    t.skip('FFmpeg unavailable to generate test clip');
    return;
  }

  process.env.NODE_ENV = 'test';
  const { server, io } = createTogetherApp({ dbPath: ':memory:' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port: serverPort } = server.address();
  const baseUrl = `http://127.0.0.1:${serverPort}`;

  const spawnVlcHeadless = async () => {
    const httpPort = await findFreeLoopbackPort(0);
    const password = crypto.randomBytes(8).toString('hex');
    const proc = spawn(
      vlcExe,
      [
        '-I',
        'dummy',
        '--dummy-quiet',
        '--vout=dummy',
        '--aout=dummy',
        '--extraintf=http',
        '--http-host=127.0.0.1',
        `--http-port=${httpPort}`,
        `--http-password=${password}`,
        '--loop',
        sampleMp4,
      ],
      { stdio: 'ignore', windowsHide: true }
    );
    const client = createVlcHttpClient({ host: '127.0.0.1', port: httpPort, password });
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      try {
        const st = await client.getStatus();
        if (st.durationSec >= 10) {
          await client.forcePause();
          await client.seekTo(0);
          return { proc, client };
        }
      } catch {
        // Wait for VLC HTTP interface
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    proc.kill();
    throw new Error('Timed out waiting for headless VLC instance');
  };

  let vlc1;
  let vlc2;
  let sock1;
  let sock2;
  let engine1;
  let engine2;

  try {
    // Register & pair two room members
    const jarA = async (p, body) => {
      const r = await fetch(`${baseUrl}${p}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { cookie: r.headers.getSetCookie()[0].split(';')[0], data: await r.json() };
    };
    const a = await jarA('/api/auth/register', { name: 'Aarav', email: 'ra@test.com', password: 'password123' });
    const b = await jarA('/api/auth/register', { name: 'Meera', email: 'rb@test.com', password: 'password123' });

    const roomRes = await fetch(`${baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: a.cookie },
      body: JSON.stringify({ name: 'Real VLC Test' }),
    }).then((r) => r.json());

    await fetch(`${baseUrl}/api/rooms/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: b.cookie },
      body: JSON.stringify({ inviteCode: roomRes.room.inviteCode }),
    });

    const pairA = await fetch(`${baseUrl}/api/vlc/pair/code`, {
      method: 'POST',
      headers: { Cookie: a.cookie },
    }).then((r) => r.json());
    const pairB = await fetch(`${baseUrl}/api/vlc/pair/code`, {
      method: 'POST',
      headers: { Cookie: b.cookie },
    }).then((r) => r.json());

    const exA = await fetch(`${baseUrl}/api/vlc/pair/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairingCode: pairA.pairingCode, deviceName: 'Real-VLC-1' }),
    }).then((r) => r.json());
    const exB = await fetch(`${baseUrl}/api/vlc/pair/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairingCode: pairB.pairingCode, deviceName: 'Real-VLC-2' }),
    }).then((r) => r.json());

    [vlc1, vlc2] = await Promise.all([spawnVlcHeadless(), spawnVlcHeadless()]);

    sock1 = ioc(baseUrl, { auth: { bridgeToken: exA.bridgeToken }, reconnection: false });
    sock2 = ioc(baseUrl, { auth: { bridgeToken: exB.bridgeToken }, reconnection: false });
    await Promise.all([
      new Promise((r) => sock1.on('connect', r)),
      new Promise((r) => sock2.on('connect', r)),
    ]);

    engine1 = createVlcSyncEngine({ vlcClient: vlc1.client, socket: sock1, deviceId: exA.deviceId, pollMs: 200 });
    engine2 = createVlcSyncEngine({ vlcClient: vlc2.client, socket: sock2, deviceId: exB.deviceId, pollMs: 200 });
    engine1.start();
    engine2.start();

    await new Promise((r) => setTimeout(r, 450));

    // 1. Host presses PLAY in VLC 1 -> VLC 2 starts playing
    await vlc1.client.forceResume();
    await new Promise((r) => setTimeout(r, 900));
    const s2Play = await vlc2.client.getStatus();
    assert.equal(s2Play.state, 'playing');

    // 2. Host SEEKS to 10s in VLC 1 -> VLC 2 jumps near 10s
    await vlc1.client.seekTo(10);
    await new Promise((r) => setTimeout(r, 900));
    const s2Seek = await vlc2.client.getStatus();
    assert.ok(s2Seek.positionSec >= 9 && s2Seek.positionSec <= 14, `Expected VLC 2 near 10s, got ${s2Seek.positionSec}`);

    // 3. Host presses PAUSE in VLC 1 -> VLC 2 pauses
    await vlc1.client.forcePause();
    await new Promise((r) => setTimeout(r, 900));
    const s2Pause = await vlc2.client.getStatus();
    assert.equal(s2Pause.state, 'paused');
  } finally {
    engine1?.stop();
    engine2?.stop();
    sock1?.close();
    sock2?.close();
    vlc1?.proc?.kill();
    vlc2?.proc?.kill();
    io.close();
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => setTimeout(resolve, 400));
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore Windows file lock if VLC is still exiting
    }
  }
});
