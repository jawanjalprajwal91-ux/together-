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

test('Phase 4: Watch Room Playback Sync, Security & Couple Extras Persistence', async () => {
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
      body: { name: 'Aarav', email: 'm1@example.com', password: 'password123' },
    });
    await clientB.request('/api/auth/register', {
      method: 'POST',
      body: { name: 'Meera', email: 'm2@example.com', password: 'password123' },
    });
    await clientOutsider.request('/api/auth/register', {
      method: 'POST',
      body: { name: 'Outsider', email: 'm3@example.com', password: 'password123' },
    });

    // Outsider blocked from movie state & extras
    assert.equal((await clientOutsider.request('/api/movie/state')).status, 403);
    assert.equal((await clientOutsider.request('/api/extras')).status, 403);

    const roomRes = await clientA.request('/api/rooms', {
      method: 'POST',
      body: { name: 'Cinema Room', togetherSince: '2024-06-01' },
    });
    await clientB.request('/api/rooms/join', {
      method: 'POST',
      body: { inviteCode: roomRes.data.room.inviteCode },
    });

    const sockA = ioc(baseUrl, { extraHeaders: { Cookie: clientA.getCookieHeader() }, reconnection: false });
    const sockB = ioc(baseUrl, { extraHeaders: { Cookie: clientB.getCookieHeader() }, reconnection: false });
    await Promise.all([
      new Promise((resolve) => sockA.on('connect', resolve)),
      new Promise((resolve) => sockB.on('connect', resolve)),
    ]);

    // 1. Unsafe URL protocol rejected
    const badLoad = await new Promise((resolve) => {
      sockA.emit(
        'movie:load',
        { title: 'Bad', sourceType: 'url', mediaUrl: 'javascript:alert(1)' },
        resolve
      );
    });
    assert.equal(badLoad.ok, false);

    // 2. Valid movie load syncs to partner
    const movieLoadedAtB = new Promise((resolve) => {
      sockB.on('movie:state', resolve);
    });
    const goodLoad = await new Promise((resolve) => {
      sockA.emit(
        'movie:load',
        {
          title: 'Big Buck Bunny',
          sourceType: 'url',
          mediaUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
        },
        resolve
      );
    });
    assert.equal(goodLoad.ok, true);
    const loadedB = await movieLoadedAtB;
    assert.equal(loadedB.playback.title, 'Big Buck Bunny');
    assert.equal(loadedB.playback.status, 'paused');

    // 3. Play & Seek controls broadcast and persist
    const playAtB = new Promise((resolve) => {
      sockB.on('movie:control', (payload) => {
        if (payload.action === 'play') resolve(payload);
      });
    });
    sockA.emit('movie:control', { action: 'play', positionSec: 42.5, durationSec: 596, seq: 1 });
    const playPayload = await playAtB;
    assert.equal(playPayload.playback.status, 'playing');
    assert.equal(playPayload.playback.positionSec, 42.5);

    const savedState = await clientB.request('/api/movie/state');
    assert.equal(savedState.status, 200);
    assert.equal(savedState.data.playback.positionSec, 42.5);
    assert.equal(savedState.data.playback.status, 'playing');

    // 4. Heartbeat relays to partner
    const hbAtB = new Promise((resolve) => {
      sockB.on('movie:partner_progress', resolve);
    });
    sockA.emit('movie:heartbeat', { positionSec: 45, durationSec: 596, status: 'playing' });
    const hb = await hbAtB;
    assert.equal(hb.positionSec, 45);

    // 5. Extras CRUD & live broadcast
    const extrasSignalAtB = new Promise((resolve) => {
      sockB.on('extras:updated', resolve);
    });

    await clientA.request('/api/extras/dates', {
      method: 'POST',
      body: { title: 'Anniversary', eventDate: '2026-06-01', category: 'Anniversary', recurring: true },
    });
    await extrasSignalAtB;

    const favRes = await clientA.request('/api/extras/favorites', {
      method: 'POST',
      body: { title: 'Interstellar', genre: 'Sci-Fi', note: 'Must watch together' },
    });
    assert.equal(favRes.status, 201);
    const favId = favRes.data.favoriteMovies[0].id;

    await clientB.request(`/api/extras/favorites/${favId}`, {
      method: 'PATCH',
      body: { watched: true },
    });
    await clientA.request('/api/extras/history', {
      method: 'POST',
      body: { title: 'Big Buck Bunny', sourceType: 'url', durationSec: 596, rating: 5, note: 'Cute!' },
    });
    await clientB.request('/api/extras/memories', {
      method: 'POST',
      body: { title: 'First Online Movie Night', memoryDate: '2026-12-17', moodEmoji: '🍿', story: 'Synced smoothly!' },
    });

    const allExtras = await clientB.request('/api/extras');
    assert.equal(allExtras.status, 200);
    assert.equal(allExtras.data.specialDates.length, 1);
    assert.equal(allExtras.data.favoriteMovies[0].watched, true);
    assert.equal(allExtras.data.movieHistory.length, 1);
    assert.equal(allExtras.data.memories.length, 1);

    sockA.close();
    sockB.close();
  } finally {
    io.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
