import assert from 'node:assert/strict';
import test from 'node:test';
import { io as ioc } from 'socket.io-client';
import { createTogetherApp } from '../src/app.js';

function createCookieJarFetch(baseUrl) {
  let cookieHeader = '';
  return {
    getCookieHeader: () => cookieHeader,
    async request(path, { method = 'GET', body, headers: extraHeaders = {} } = {}) {
      const headers = { ...extraHeaders };
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      if (cookieHeader && !headers.Authorization) headers.Cookie = cookieHeader;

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

test('Phase 5: VLC Pairing Security, Bridge Socket Sync & Disconnect', async () => {
  process.env.NODE_ENV = 'test';
  const { server, io } = createTogetherApp({ dbPath: ':memory:' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const clientA = createCookieJarFetch(baseUrl);
  const clientB = createCookieJarFetch(baseUrl);

  try {
    // 1. Unauthenticated pairing blocked
    assert.equal((await clientA.request('/api/vlc/pair/code', { method: 'POST' })).status, 401);

    const regA = await clientA.request('/api/auth/register', {
      method: 'POST',
      body: { name: 'Aarav', email: 'vlca@example.com', password: 'password123' },
    });
    const regB = await clientB.request('/api/auth/register', {
      method: 'POST',
      body: { name: 'Meera', email: 'vlcb@example.com', password: 'password123' },
    });
    const userA = regA.data.user;
    const userB = regB.data.user;

    const roomRes = await clientA.request('/api/rooms', {
      method: 'POST',
      body: { name: 'VLC Cinema' },
    });
    await clientB.request('/api/rooms/join', {
      method: 'POST',
      body: { inviteCode: roomRes.data.room.inviteCode },
    });

    // 2. Generate single-use pairing codes
    const pairCodeA = await clientA.request('/api/vlc/pair/code', { method: 'POST' });
    assert.equal(pairCodeA.status, 201);
    assert.match(pairCodeA.data.pairingCode, /^VLC-[A-Z2-9]{4}-[A-Z2-9]{4}$/);

    const pairCodeB = await clientB.request('/api/vlc/pair/code', { method: 'POST' });
    assert.equal(pairCodeB.status, 201);

    // Exchange code A once -> succeeds
    const exA = await createCookieJarFetch(baseUrl).request('/api/vlc/pair/exchange', {
      method: 'POST',
      body: { pairingCode: pairCodeA.data.pairingCode, deviceName: 'PC-A' },
    });
    assert.equal(exA.status, 200);
    assert.ok(exA.data.bridgeToken);

    // Reuse same pairing code -> rejected (single-use)
    const exAReuse = await createCookieJarFetch(baseUrl).request('/api/vlc/pair/exchange', {
      method: 'POST',
      body: { pairingCode: pairCodeA.data.pairingCode, deviceName: 'PC-Evil' },
    });
    assert.equal(exAReuse.status, 403);

    // Scoped bridgeToken cannot access REST chat or user session
    const bridgeTryChat = await createCookieJarFetch(baseUrl).request('/api/chat/messages', {
      headers: { Authorization: `Bearer ${exA.data.bridgeToken}` },
    });
    assert.equal(bridgeTryChat.status, 401);

    const exB = await createCookieJarFetch(baseUrl).request('/api/vlc/pair/exchange', {
      method: 'POST',
      body: { pairingCode: pairCodeB.data.pairingCode, deviceName: 'PC-B' },
    });
    assert.equal(exB.status, 200);

    // 3. Connect web socket + both VLC bridge sockets
    const webSockA = ioc(baseUrl, { extraHeaders: { Cookie: clientA.getCookieHeader() }, reconnection: false });
    const bridgeSockA = ioc(baseUrl, { auth: { bridgeToken: exA.data.bridgeToken }, reconnection: false });
    const bridgeSockB = ioc(baseUrl, { auth: { bridgeToken: exB.data.bridgeToken }, reconnection: false });

    await Promise.all([
      new Promise((resolve) => webSockA.on('connect', resolve)),
      new Promise((resolve) => bridgeSockA.on('connect', resolve)),
      new Promise((resolve) => bridgeSockB.on('connect', resolve)),
    ]);

    const statusBoth = await clientA.request('/api/vlc/status');
    assert.equal(statusBoth.status, 200);
    assert.equal(statusBoth.data.bridges[userA.id].connected, true);
    assert.equal(statusBoth.data.bridges[userB.id].connected, true);

    // 4. Bridge A emits PLAY -> Bridge B receives vlc:sync & Web UI sees updated state
    const syncAtBridgeB = new Promise((resolve) => {
      bridgeSockB.on('vlc:sync', (p) => {
        if (p.action === 'play') resolve(p);
      });
    });

    bridgeSockA.emit('vlc:event', {
      action: 'play',
      state: 'playing',
      positionSec: 120,
      durationSec: 3600,
      rate: 1,
      mediaTitle: 'OurMovie.mp4',
      seq: 1,
    });

    const syncedPlay = await syncAtBridgeB;
    assert.equal(syncedPlay.positionSec, 120);
    assert.equal(syncedPlay.state, 'playing');

    // 5. Web UI sends manual resync -> both bridges receive it
    const resyncAtB = new Promise((resolve) => {
      bridgeSockB.on('vlc:sync', (p) => {
        if (p.action === 'resync') resolve(p);
      });
    });
    webSockA.emit('vlc:command', { action: 'resync', positionSec: 250 });
    const resyncPayload = await resyncAtB;
    assert.equal(resyncPayload.positionSec, 250);

    // 6. Disconnect Bridge A from room UI -> bridge disconnected & state cleared
    const discRes = await clientA.request('/api/vlc/disconnect', { method: 'POST' });
    assert.equal(discRes.status, 200);
    assert.equal(discRes.data.bridges[userA.id], undefined);
    assert.equal(discRes.data.bridges[userB.id].connected, true);

    webSockA.close();
    bridgeSockA.close();
    bridgeSockB.close();
  } finally {
    io.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
