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

test('Phase 3: Voice ICE Config, Private WebRTC Signaling & Room Isolation', async () => {
  process.env.NODE_ENV = 'test';
  const { server, io } = createTogetherApp({ dbPath: ':memory:' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const clientA = createCookieJarFetch(baseUrl);
  const clientB = createCookieJarFetch(baseUrl);
  const clientOutsider = createCookieJarFetch(baseUrl);

  try {
    // 1. Unauthenticated ICE endpoint blocked
    const unauthIce = await clientA.request('/api/voice/ice-servers');
    assert.equal(unauthIce.status, 401);

    const regA = await clientA.request('/api/auth/register', {
      method: 'POST',
      body: { name: 'Aarav', email: 'va@example.com', password: 'password123' },
    });
    const regB = await clientB.request('/api/auth/register', {
      method: 'POST',
      body: { name: 'Meera', email: 'vb@example.com', password: 'password123' },
    });
    const regOut = await clientOutsider.request('/api/auth/register', {
      method: 'POST',
      body: { name: 'Outsider', email: 'vc@example.com', password: 'password123' },
    });

    const userA = regA.data.user;
    const userB = regB.data.user;
    const userOut = regOut.data.user;

    // Authenticated ICE servers available
    const iceRes = await clientA.request('/api/voice/ice-servers');
    assert.equal(iceRes.status, 200);
    assert.ok(Array.isArray(iceRes.data.iceServers));
    assert.ok(iceRes.data.iceServers.length >= 1);

    const roomRes = await clientA.request('/api/rooms', {
      method: 'POST',
      body: { name: 'Voice Room' },
    });
    await clientB.request('/api/rooms/join', {
      method: 'POST',
      body: { inviteCode: roomRes.data.room.inviteCode },
    });

    const sockA = ioc(baseUrl, { extraHeaders: { Cookie: clientA.getCookieHeader() }, reconnection: false });
    const sockB = ioc(baseUrl, { extraHeaders: { Cookie: clientB.getCookieHeader() }, reconnection: false });
    const sockOut = ioc(baseUrl, { extraHeaders: { Cookie: clientOutsider.getCookieHeader() }, reconnection: false });

    await Promise.all([
      new Promise((resolve) => sockA.on('connect', resolve)),
      new Promise((resolve) => sockB.on('connect', resolve)),
      new Promise((resolve) => sockOut.on('connect', resolve)),
    ]);

    let outsiderReceivedSignal = false;
    sockOut.on('voice:signal', () => {
      outsiderReceivedSignal = true;
    });
    sockOut.on('voice:room_state', () => {
      outsiderReceivedSignal = true;
    });

    // 2. Voice state updates propagate within room
    const stateSeenByB = new Promise((resolve) => {
      sockB.on('voice:room_state', (payload) => {
        if (payload.states?.[userA.id]?.micOn === true) {
          resolve(payload.states[userA.id]);
        }
      });
    });
    sockA.emit('voice:state', { micOn: true, muted: false });
    const stateA = await stateSeenByB;
    assert.equal(stateA.micOn, true);
    assert.equal(stateA.muted, false);

    // 3. WebRTC signal relays strictly to partner in same room
    const signalAtB = new Promise((resolve) => {
      sockB.on('voice:signal', resolve);
    });
    sockA.emit('voice:signal', {
      toUserId: userB.id,
      description: { type: 'offer', sdp: 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n' },
    });
    const relayed = await signalAtB;
    assert.equal(relayed.fromUserId, userA.id);
    assert.equal(relayed.description.type, 'offer');

    // Attempt to signal outsider must be ignored
    sockA.emit('voice:signal', {
      toUserId: userOut.id,
      description: { type: 'offer', sdp: 'fake' },
    });

    await new Promise((r) => setTimeout(r, 120));
    assert.equal(outsiderReceivedSignal, false);

    // 4. Disconnecting A clears A's voice state for B
    const clearedAtB = new Promise((resolve) => {
      sockB.on('voice:room_state', (payload) => {
        if (!payload.states?.[userA.id]) {
          resolve(payload);
        }
      });
    });
    sockA.close();
    const cleared = await clearedAtB;
    assert.equal(cleared.states[userA.id], undefined);

    sockB.close();
    sockOut.close();
  } finally {
    io.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
