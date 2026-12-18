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
        const pairs = setCookie.map((entry) => entry.split(';')[0]);
        cookieHeader = pairs.join('; ');
      }

      const data = await res.json().catch(() => null);
      return { status: res.status, data };
    },
  };
}

test('Phase 2: Private Real-Time Chat, Delivered/Read Receipts, Emojis & Goodnight', async () => {
  process.env.NODE_ENV = 'test';
  const { server, io } = createTogetherApp({ dbPath: ':memory:' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const clientA = createCookieJarFetch(baseUrl);
  const clientB = createCookieJarFetch(baseUrl);
  const clientOutsider = createCookieJarFetch(baseUrl);

  try {
    await clientA.request('/api/auth/register', {
      method: 'POST',
      body: { name: 'Aarav', email: 'a@example.com', password: 'password123' },
    });
    await clientB.request('/api/auth/register', {
      method: 'POST',
      body: { name: 'Meera', email: 'b@example.com', password: 'password123' },
    });
    await clientOutsider.request('/api/auth/register', {
      method: 'POST',
      body: { name: 'Outsider', email: 'c@example.com', password: 'password123' },
    });

    // Outsider not in room cannot read/send chat
    const outsiderMsgs = await clientOutsider.request('/api/chat/messages');
    assert.equal(outsiderMsgs.status, 403);

    const roomRes = await clientA.request('/api/rooms', {
      method: 'POST',
      body: { name: 'Starlight Room' },
    });
    const inviteCode = roomRes.data.room.inviteCode;

    await clientB.request('/api/rooms/join', {
      method: 'POST',
      body: { inviteCode },
    });

    // Connect only A first while B is offline
    const sockA = ioc(baseUrl, {
      extraHeaders: { Cookie: clientA.getCookieHeader() },
      reconnection: false,
    });
    await new Promise((resolve) => sockA.on('connect', resolve));

    // A sends message while B is offline -> deliveredAt is null initially
    const offlineSend = await new Promise((resolve) => {
      sockA.emit('chat:send', { body: 'Miss you ❤️🍿', kind: 'text' }, resolve);
    });
    assert.equal(offlineSend.ok, true);
    assert.equal(offlineSend.message.deliveredAt, null);
    assert.equal(offlineSend.message.readAt, null);

    // Wait for delivered event when B connects
    const deliveredPromise = new Promise((resolve) => {
      sockA.on('chat:delivered', (payload) => {
        if (payload.messageIds.includes(offlineSend.message.id)) {
          resolve(payload);
        }
      });
    });

    const sockB = ioc(baseUrl, {
      extraHeaders: { Cookie: clientB.getCookieHeader() },
      reconnection: false,
    });
    await new Promise((resolve) => sockB.on('connect', resolve));

    const deliveredPayload = await deliveredPromise;
    assert.ok(deliveredPayload.deliveredAt);

    // B sends a Goodnight message over Socket.IO -> A receives it immediately with deliveredAt
    const receivedByA = new Promise((resolve) => {
      sockA.on('chat:message', (payload) => {
        if (payload.message.kind === 'goodnight') {
          resolve(payload.message);
        }
      });
    });

    const gnSend = await new Promise((resolve) => {
      sockB.emit('chat:send', { body: 'Goodnight my love 🌙✨', kind: 'goodnight' }, resolve);
    });
    assert.equal(gnSend.ok, true);
    assert.ok(gnSend.message.deliveredAt);

    const msgAtA = await receivedByA;
    assert.equal(msgAtA.body, 'Goodnight my love 🌙✨');
    assert.equal(msgAtA.kind, 'goodnight');

    // B marks A's messages read -> A receives chat:read
    const readByB = new Promise((resolve) => {
      sockA.on('chat:read', (payload) => {
        if (payload.messageIds.includes(offlineSend.message.id)) {
          resolve(payload);
        }
      });
    });
    sockB.emit('chat:mark_read');
    const readEvent = await readByB;
    assert.ok(readEvent.readAt);

    // Verify persistent SQLite history & unread count for A (1 unread goodnight from B)
    const historyA = await clientA.request('/api/chat/messages');
    assert.equal(historyA.status, 200);
    assert.equal(historyA.data.messages.length, 2);
    assert.equal(historyA.data.unreadCount, 1);
    assert.ok(historyA.data.messages[0].readAt);

    // A marks read via REST
    const restRead = await clientA.request('/api/chat/read', { method: 'POST' });
    assert.equal(restRead.status, 200);
    assert.equal(restRead.data.messageIds.length, 1);

    const historyAAfter = await clientA.request('/api/chat/messages');
    assert.equal(historyAAfter.data.unreadCount, 0);

    // Typing indicator relays to partner
    const typingPromise = new Promise((resolve) => {
      sockA.on('chat:typing', resolve);
    });
    sockB.emit('chat:typing', { isTyping: true });
    const typingEvent = await typingPromise;
    assert.equal(typingEvent.isTyping, true);

    sockA.close();
    sockB.close();
  } finally {
    io.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
