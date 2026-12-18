export function createVlcHttpClient({ host = '127.0.0.1', port, password }) {
  if (host !== '127.0.0.1' && host !== 'localhost') {
    throw new Error('Security restriction: VLC HTTP client only connects to localhost (127.0.0.1).');
  }

  const baseUrl = `http://${host}:${port}/requests/status.json`;
  const authHeader = `Basic ${Buffer.from(`:${password}`).toString('base64')}`;

  async function request(query = '') {
    const url = query ? `${baseUrl}?${query}` : baseUrl;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      const res = await fetch(url, {
        headers: { Authorization: authHeader },
        signal: controller.signal,
      });
      if (res.status === 401) {
        throw new Error('VLC HTTP password rejected (401 Unauthorized).');
      }
      if (!res.ok) {
        throw new Error(`VLC HTTP returned status ${res.status}.`);
      }
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  function parseStatus(json) {
    const meta = json?.information?.category?.meta || {};
    const mediaTitle = String(meta.title || meta.filename || '').trim();
    const rawState = String(json?.state || 'stopped').toLowerCase();
    const state = rawState === 'playing' || rawState === 'paused' ? rawState : 'stopped';
    return {
      state,
      positionSec: Math.max(0, Number(json?.time) || 0),
      durationSec: Math.max(0, Number(json?.length) || 0),
      rate: Math.max(0.25, Math.min(4, Number(json?.rate) || 1)),
      mediaTitle,
    };
  }

  return {
    async getStatus() {
      const json = await request();
      return parseStatus(json);
    },
    async forceResume() {
      const json = await request('command=pl_forceresume');
      return parseStatus(json);
    },
    async forcePause() {
      const json = await request('command=pl_forcepause');
      return parseStatus(json);
    },
    async seekTo(seconds) {
      const target = Math.max(0, Math.round(Number(seconds) || 0));
      const json = await request(`command=seek&val=${encodeURIComponent(String(target))}`);
      return parseStatus(json);
    },
    async playFile(fileUri) {
      const json = await request(`command=in_play&input=${encodeURIComponent(String(fileUri))}`);
      return parseStatus(json);
    },
  };
}
