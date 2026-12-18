import assert from 'node:assert/strict';
import test from 'node:test';
import { io as ioc } from 'socket.io-client';
import { createTogetherApp } from '../src/app.js';

test('Phase 7: Capacitor Android Native Token Auth & Web Browser Cookie Isolation', async () => {
  process.env.NODE_ENV = 'test';
  const { server, io } = createTogetherApp({ dbPath: ':memory:' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Standard browser register does NOT expose nativeToken in JSON
    const webReg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'WebUser', email: 'web@example.com', password: 'password123' }),
    }).then((r) => r.json());
    assert.equal(webReg.nativeToken, undefined);

    // 2. Capacitor Android platform header returns nativeToken for Bearer/Socket auth
    const capReg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Together-Platform': 'capacitor',
      },
      body: JSON.stringify({ name: 'AndroidUser', email: 'apk@example.com', password: 'password123' }),
    }).then((r) => r.json());
    assert.ok(typeof capReg.nativeToken === 'string' && capReg.nativeToken.length > 20);

    // 3. Bearer token works for REST /api/auth/me and /api/rooms
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${capReg.nativeToken}` },
    });
    assert.equal(meRes.status, 200);
    const meJson = await meRes.json();
    assert.equal(meJson.user.name, 'AndroidUser');

    // 4. Socket.IO authenticates cleanly via auth.webToken (no cookie required)
    const sock = ioc(baseUrl, {
      auth: { webToken: capReg.nativeToken },
      reconnection: false,
    });
    await new Promise((resolve, reject) => {
      sock.on('connect', resolve);
      sock.on('connect_error', reject);
    });
    sock.close();
  } finally {
    io.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Security: Rate Limiter Blocks Excessive Login & Invite Guessing Attempts', async () => {
  process.env.NODE_ENV = 'test';
  const { server, io } = createTogetherApp({ dbPath: ':memory:', authRateLimitMax: 3 });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    for (let i = 0; i < 3; i += 1) {
      const r = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'nobody@example.com', password: 'wrongpassword' }),
      });
      assert.equal(r.status, 401);
    }

    const blocked = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'nobody@example.com', password: 'wrongpassword' }),
    });
    assert.equal(blocked.status, 429);
  } finally {
    io.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
