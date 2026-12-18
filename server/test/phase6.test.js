import assert from 'node:assert/strict';
import test from 'node:test';
import { io as ioc } from 'socket.io-client';
import { createTogetherApp } from '../src/app.js';

function createCookieJarFetch(baseUrl) {
  let cookieHeader = '';
  return {
    getCookieHeader: () => cookieHeader,
    async request(path, { method = 'GET', body } = {}) {
      const headers = {};
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      if (cookieHeader) headers.Cookie = cookieHeader;

      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });

      const setCookie = res.headers.getSetCookie?.() || [];
      if (setCookie.length > 0) {
        cookieHeader = setCookie.map((entry) => entry.split(';')[0]).join('; ');
      }
      const data = await res.json().catch(() => null);
      return { status: res.status, data };
    },
  };
}

test('Phase 6: Bidirectional Cross-Mode Sync (Windows VLC Bridge <-> Android Movie Room)', async () => {
  process.env.NODE_ENV = 'test';
  const { server, io } = createTogetherApp({ dbPath: ':memory:' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const clientWin = createCookieJarFetch(baseUrl);
  const clientAndroid = createCookieJarFetch(baseUrl);

  try {
    await clientWin.request('/api/auth/register', {
      method: 'POST',
      body: { name: 'WindowsHost', email: 'win@example.com', password: 'password123' },
    });
    await clientAndroid.request('/api/auth/register', {
      method: 'POST',
      body: { name: 'AndroidPartner', email: 'and@example.com', password: 'password123' },
    });

    const roomRes = await clientWin.request('/api/rooms', {
      method: 'POST',
      body: { name: 'Cross Sync Room' },
    });
    await clientAndroid.request('/api/rooms/join', {
      method: 'POST',
      body: { inviteCode: roomRes.data.room.inviteCode },
    });

    const pairRes = await clientWin.request('/api/vlc/pair/code', { method: 'POST' });
    const exRes = await createCookieJarFetch(baseUrl).request('/api/vlc/pair/exchange', {
      method: 'POST',
      body: { pairingCode: pairRes.data.pairingCode, deviceName: 'Win-VLC' },
    });

    const winVlcSock = ioc(baseUrl, { auth: { bridgeToken: exRes.data.bridgeToken }, reconnection: false });
    const androidWebSock = ioc(baseUrl, { extraHeaders: { Cookie: clientAndroid.getCookieHeader() }, reconnection: false });

    await Promise.all([
      new Promise((r) => winVlcSock.on('connect', r)),
      new Promise((r) => androidWebSock.on('connect', r)),
    ]);

    // 1. Windows VLC plays -> Android Movie Room receives movie:control
    const moviePlayAtAndroid = new Promise((resolve) => {
      androidWebSock.on('movie:control', (p) => {
        if (p.action === 'play') resolve(p);
      });
    });

    winVlcSock.emit('vlc:event', {
      action: 'play',
      state: 'playing',
      positionSec: 80,
      durationSec: 2400,
      rate: 1,
      mediaTitle: 'Interstellar.mkv',
      seq: 1,
    });
    const androidPlay = await moviePlayAtAndroid;
    assert.equal(androidPlay.playback.status, 'playing');
    assert.equal(androidPlay.playback.positionSec, 80);

    // 2. Android Movie Room seeks & pauses -> Windows VLC bridge receives vlc:sync
    const seekAtWinVlc = new Promise((resolve) => {
      winVlcSock.on('vlc:sync', (p) => {
        if (p.action === 'seek' && p.originDeviceId === 'movie-room-ui') resolve(p);
      });
    });

    androidWebSock.emit('movie:control', { action: 'seek', positionSec: 145, durationSec: 2400, seq: 1 });
    const winSeek = await seekAtWinVlc;
    assert.equal(winSeek.positionSec, 145);

    const hbAtWinVlc = new Promise((resolve) => {
      winVlcSock.on('vlc:sync', (p) => {
        if (p.action === 'heartbeat' && p.originDeviceId === 'movie-room-ui') resolve(p);
      });
    });
    androidWebSock.emit('movie:heartbeat', { positionSec: 150, durationSec: 2400, status: 'playing' });
    const winHb = await hbAtWinVlc;
    assert.equal(winHb.positionSec, 150);

    winVlcSock.close();
    androidWebSock.close();
  } finally {
    io.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
