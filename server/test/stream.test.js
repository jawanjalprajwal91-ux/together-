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

test('Direct 1-Phone Movie Stream: Room-Isolated Offer, Chunk Relay & Stop', async () => {
  process.env.NODE_ENV = 'test';
  const { server, io } = createTogetherApp({ dbPath: ':memory:' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const clientHost = createCookieJarFetch(baseUrl);
  const clientPartner = createCookieJarFetch(baseUrl);
  const clientOutsider = createCookieJarFetch(baseUrl);

  try {
    const regHost = await clientHost.request('/api/auth/register', {
      method: 'POST',
      body: { name: 'Prajwal', email: 'host-s@example.com', password: 'password123' },
    });
    const hostId = regHost.data.user.id;

    const regPartner = await clientPartner.request('/api/auth/register', {
      method: 'POST',
      body: { name: 'Partner', email: 'partner-s@example.com', password: 'password123' },
    });
    const partnerId = regPartner.data.user.id;

    await clientOutsider.request('/api/auth/register', {
      method: 'POST',
      body: { name: 'Stranger', email: 'stranger-s@example.com', password: 'password123' },
    });

    const created = await clientHost.request('/api/rooms', {
      method: 'POST',
      body: { name: 'Cinema Two' },
    });
    await clientPartner.request('/api/rooms/join', {
      method: 'POST',
      body: { inviteCode: created.data.room.inviteCode },
    });

    const sHost = ioc(baseUrl, { extraHeaders: { Cookie: clientHost.getCookieHeader() } });
    const sPartner = ioc(baseUrl, { extraHeaders: { Cookie: clientPartner.getCookieHeader() } });
    const sOutsider = ioc(baseUrl, { extraHeaders: { Cookie: clientOutsider.getCookieHeader() } });

    await Promise.all([
      new Promise((r) => sHost.on('connect', r)),
      new Promise((r) => sPartner.on('connect', r)),
      new Promise((r) => sOutsider.on('connect', r)),
    ]);

    let outsiderReceived = false;
    sOutsider.on('stream:offer', () => {
      outsiderReceived = true;
    });
    sOutsider.on('stream:chunk_req', () => {
      outsiderReceived = true;
    });

    const partnerOfferPromise = new Promise((resolve) => {
      sPartner.once('stream:offer', resolve);
    });

    await new Promise((resolve) => {
      sHost.emit(
        'stream:offer',
        {
          streamId: 'stream-test-1',
          title: 'Our Movie.mkv',
          fileSize: 104857600,
          mimeType: 'video/x-matroska',
        },
        (ack) => {
          assert.equal(ack.ok, true);
          resolve();
        }
      );
    });

    const offer = await partnerOfferPromise;
    assert.equal(offer.streamId, 'stream-test-1');
    assert.equal(offer.hostUserId, hostId);
    assert.equal(offer.title, 'Our Movie.mkv');

    // Partner requests chunk -> Host responds -> Partner receives
    const hostReqPromise = new Promise((resolve) => {
      sHost.once('stream:chunk_req', resolve);
    });
    const partnerResPromise = new Promise((resolve) => {
      sPartner.once('stream:chunk_res', resolve);
    });

    sPartner.emit('stream:chunk_req', {
      toUserId: hostId,
      streamId: 'stream-test-1',
      reqId: 'req-1',
      offset: 0,
      length: 49152,
    });
    const reqPayload = await hostReqPromise;
    assert.equal(reqPayload.fromUserId, partnerId);
    assert.equal(reqPayload.reqId, 'req-1');

    sHost.emit('stream:chunk_res', {
      toUserId: partnerId,
      streamId: 'stream-test-1',
      reqId: 'req-1',
      data: 'QUJDRA==',
    });
    const resPayload = await partnerResPromise;
    assert.equal(resPayload.data, 'QUJDRA==');

    // Outsider cannot request chunks from Host
    let hostGotOutsiderReq = false;
    sHost.once('stream:chunk_req', () => {
      hostGotOutsiderReq = true;
    });
    sOutsider.emit('stream:chunk_req', {
      toUserId: hostId,
      streamId: 'stream-test-1',
      reqId: 'bad-req',
      offset: 0,
      length: 1024,
    });

    const stopPromise = new Promise((resolve) => {
      sPartner.once('stream:stopped', resolve);
    });
    sHost.emit('stream:stop');
    const stopEvt = await stopPromise;
    assert.equal(stopEvt.streamId, 'stream-test-1');

    await new Promise((r) => setTimeout(r, 80));
    assert.equal(outsiderReceived, false);
    assert.equal(hostGotOutsiderReq, false);

    sHost.disconnect();
    sPartner.disconnect();
    sOutsider.disconnect();
  } finally {
    await new Promise((resolve) => io.close(resolve));
    if (server.listening) await new Promise((resolve) => server.close(resolve));
  }
});
