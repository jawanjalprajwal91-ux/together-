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
      if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
      }
      if (cookieHeader) {
        headers.Cookie = cookieHeader;
      }

      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });

      const setCookie = res.headers.getSetCookie?.() || [];
      if (setCookie.length > 0) {
        const pairs = setCookie.map((entry) => entry.split(';')[0]);
        const cleared = setCookie.some((entry) => entry.includes('Max-Age=0') || entry.includes('Expires=Thu, 01 Jan 1970'));
        cookieHeader = cleared ? '' : pairs.join('; ');
      }

      const data = await res.json().catch(() => null);
      return { status: res.status, data };
    },
  };
}

test('Phase 1: Auth, Private 2-Person Room, Invite Revocation & Live Presence', async () => {
  process.env.NODE_ENV = 'test';
  const { server, io } = createTogetherApp({ dbPath: ':memory:' });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const clientA = createCookieJarFetch(baseUrl);
  const clientB = createCookieJarFetch(baseUrl);
  const clientC = createCookieJarFetch(baseUrl);

  try {
    // 1. Unauthenticated access blocked
    const unauth = await clientA.request('/api/auth/me');
    assert.equal(unauth.status, 401);

    const unauthRoom = await clientA.request('/api/rooms/current');
    assert.equal(unauthRoom.status, 401);

    // 2. Register three users
    const regA = await clientA.request('/api/auth/register', {
      method: 'POST',
      body: { name: 'Aarav', email: 'aarav@example.com', password: 'password123', avatarEmoji: '🌌' },
    });
    assert.equal(regA.status, 201);
    assert.equal(regA.data.user.password_hash, undefined);

    const regB = await clientB.request('/api/auth/register', {
      method: 'POST',
      body: { name: 'Meera', email: 'meera@example.com', password: 'password123', avatarEmoji: '🌸' },
    });
    assert.equal(regB.status, 201);

    const regC = await clientC.request('/api/auth/register', {
      method: 'POST',
      body: { name: 'Stranger', email: 'stranger@example.com', password: 'password123' },
    });
    assert.equal(regC.status, 201);

    // Wrong password rejected
    const badLogin = await createCookieJarFetch(baseUrl).request('/api/auth/login', {
      method: 'POST',
      body: { email: 'aarav@example.com', password: 'wrongpassword' },
    });
    assert.equal(badLogin.status, 401);

    // 3. Create private room by A
    const createRoom = await clientA.request('/api/rooms', {
      method: 'POST',
      body: { name: 'Midnight Cinema', togetherSince: '2025-02-14' },
    });
    assert.equal(createRoom.status, 201);
    assert.equal(createRoom.data.room.memberCount, 1);
    assert.equal(createRoom.data.room.maxMembers, 2);
    assert.match(createRoom.data.room.inviteCode, /^TGTH-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const firstInvite = createRoom.data.room.inviteCode;

    // 4. B joins with invite code
    const joinB = await clientB.request('/api/rooms/join', {
      method: 'POST',
      body: { inviteCode: firstInvite },
    });
    assert.equal(joinB.status, 200);
    assert.equal(joinB.data.room.memberCount, 2);

    // 5. C (3rd unauthorized user) is blocked because room is capped at 2
    const joinCBlocked = await clientC.request('/api/rooms/join', {
      method: 'POST',
      body: { inviteCode: firstInvite },
    });
    assert.equal(joinCBlocked.status, 403);

    // 6. Revoke invite & B leaves -> old invite must fail for C
    const revoke = await clientA.request('/api/rooms/invite/revoke', { method: 'POST' });
    assert.equal(revoke.status, 200);
    assert.equal(revoke.data.room.hasActiveInvite, false);
    assert.equal(revoke.data.room.inviteCode, null);

    const leaveB = await clientB.request('/api/rooms/leave', { method: 'POST' });
    assert.equal(leaveB.status, 200);
    assert.equal(leaveB.data.room, null);

    const joinCOldCode = await clientC.request('/api/rooms/join', {
      method: 'POST',
      body: { inviteCode: firstInvite },
    });
    assert.equal(joinCOldCode.status, 403);

    // 7. Regenerate invite -> new code works for B, old still fails
    const regen = await clientA.request('/api/rooms/invite/regenerate', { method: 'POST' });
    assert.equal(regen.status, 200);
    assert.equal(regen.data.room.hasActiveInvite, true);
    assert.notEqual(regen.data.room.inviteCode, firstInvite);

    const joinBNew = await clientB.request('/api/rooms/join', {
      method: 'POST',
      body: { inviteCode: regen.data.room.inviteCode },
    });
    assert.equal(joinBNew.status, 200);
    assert.equal(joinBNew.data.room.memberCount, 2);

    // 8. Profile update
    const profileUpdate = await clientA.request('/api/auth/profile', {
      method: 'PATCH',
      body: { bio: 'Popcorn ready', notifySound: false },
    });
    assert.equal(profileUpdate.status, 200);
    assert.equal(profileUpdate.data.user.bio, 'Popcorn ready');
    assert.equal(profileUpdate.data.user.notifySound, false);

    // 9. Socket.IO unauthorized connection rejected
    await new Promise((resolve, reject) => {
      const unauthSock = ioc(baseUrl, { autoConnect: true, reconnection: false });
      unauthSock.on('connect', () => {
        unauthSock.close();
        reject(new Error('Unauthenticated socket should not connect'));
      });
      unauthSock.on('connect_error', () => {
        unauthSock.close();
        resolve();
      });
    });

    // 10. Authenticated Socket.IO presence updates
    const sockA = ioc(baseUrl, {
      extraHeaders: { Cookie: clientA.getCookieHeader() },
      reconnection: false,
    });
    const sockB = ioc(baseUrl, {
      extraHeaders: { Cookie: clientB.getCookieHeader() },
      reconnection: false,
    });

    await Promise.all([
      new Promise((resolve) => sockA.on('connect', resolve)),
      new Promise((resolve) => sockB.on('connect', resolve)),
    ]);

    const bothOnlineRoom = await new Promise((resolve) => {
      const check = (payload) => {
        const members = payload?.room?.members || [];
        if (members.length === 2 && members.every((m) => m.isOnline)) {
          sockA.off('room:updated', check);
          resolve(payload.room);
        }
      };
      sockA.on('room:updated', check);
      // Also query current snapshot in case event already fired before listener attached
      clientA.request('/api/rooms/current').then(({ data }) => check(data));
    });

    assert.equal(bothOnlineRoom.members.filter((m) => m.isOnline).length, 2);

    // Disconnect B -> A receives offline update
    const partnerOffline = new Promise((resolve) => {
      sockA.on('room:updated', (payload) => {
        const partner = payload?.room?.members?.find((m) => !m.isSelf);
        if (partner && !partner.isOnline) {
          resolve(partner);
        }
      });
    });

    sockB.close();
    const offlinePartner = await partnerOffline;
    assert.equal(offlinePartner.isOnline, false);

    sockA.close();
  } finally {
    io.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
