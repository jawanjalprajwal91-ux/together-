export function createVlcSyncEngine({
  vlcClient,
  socket,
  deviceId,
  pollMs = 250,
  heartbeatMs = 2500,
  suppressMs = 900,
  seekThresholdSec = 1.8,
  heartbeatDriftThresholdSec = 2.0,
  onStatusUpdate = () => {},
  onLog = () => {},
}) {
  let timer = null;
  let polling = false;
  let seq = 0;
  let suppressLocalUntil = 0;
  let lastHeartbeatAt = 0;
  let lastSnapshot = null;
  let lastPollTime = Date.now();
  let vlcReachable = false;

  async function applyRemoteSync(payload) {
    if (!payload) return;
    if (payload.originDeviceId && payload.originDeviceId === deviceId) {
      return;
    }

    const action = payload.action;
    if (action === 'media') return;

    const latencySec =
      payload.state === 'playing' && payload.serverTimestamp
        ? Math.max(0, Math.min(2.0, (Date.now() - payload.serverTimestamp) / 1000))
        : 0;
    const targetPos = Math.max(0, (Number(payload.positionSec) || 0) + latencySec);

    try {
      const current = await vlcClient.getStatus();
      if (current.state === 'stopped' && !current.mediaTitle) {
        return;
      }

      const drift = Math.abs(current.positionSec - targetPos);
      let mutated = false;

      if (action === 'heartbeat') {
        if (payload.state === 'playing' && current.state === 'paused') {
          suppressLocalUntil = Date.now() + suppressMs;
          await vlcClient.forceResume();
          mutated = true;
        } else if (payload.state === 'paused' && current.state === 'playing') {
          suppressLocalUntil = Date.now() + suppressMs;
          await vlcClient.forcePause();
          mutated = true;
        }
        if (drift > heartbeatDriftThresholdSec) {
          suppressLocalUntil = Date.now() + suppressMs;
          onLog(`Auto-correcting ${drift.toFixed(1)}s drift -> ${Math.round(targetPos)}s`);
          await vlcClient.seekTo(targetPos);
          mutated = true;
        }
      } else if (action === 'play') {
        suppressLocalUntil = Date.now() + suppressMs;
        if (drift > 1.5) {
          await vlcClient.seekTo(targetPos);
          mutated = true;
        }
        if (current.state !== 'playing') {
          await vlcClient.forceResume();
          mutated = true;
        }
        onLog(`Remote PLAY synced (${Math.round(targetPos)}s)`);
      } else if (action === 'pause') {
        suppressLocalUntil = Date.now() + suppressMs;
        if (current.state === 'playing') {
          await vlcClient.forcePause();
          mutated = true;
        }
        if (drift > 0.8) {
          await vlcClient.seekTo(targetPos);
          mutated = true;
        }
        onLog(`Remote PAUSE synced (${Math.round(targetPos)}s)`);
      } else if (action === 'seek' || action === 'resync') {
        suppressLocalUntil = Date.now() + suppressMs;
        await vlcClient.seekTo(targetPos);
        if (payload.state === 'playing' && current.state !== 'playing') {
          await vlcClient.forceResume();
        } else if (payload.state === 'paused' && current.state === 'playing') {
          await vlcClient.forcePause();
        }
        mutated = true;
        onLog(`Remote ${action.toUpperCase()} synced -> ${Math.round(targetPos)}s`);
      }

      if (mutated) {
        const updated = await vlcClient.getStatus();
        lastSnapshot = updated;
        lastPollTime = Date.now();
        suppressLocalUntil = Date.now() + suppressMs;
        onStatusUpdate(updated);
      }
    } catch (err) {
      onLog(`Sync apply error: ${err.message}`);
    }
  }

  async function pollOnce() {
    if (polling) return;
    polling = true;
    try {
      const now = Date.now();
      const status = await vlcClient.getStatus();

      if (!vlcReachable) {
        vlcReachable = true;
        onLog('Connected to local VLC HTTP interface (127.0.0.1).');
      }

      onStatusUpdate(status);

      if (!lastSnapshot) {
        lastSnapshot = status;
        lastPollTime = now;
        lastHeartbeatAt = now;
        socket.emit('vlc:event', {
          action: 'heartbeat',
          ...status,
          seq: ++seq,
        });
        return;
      }

      if (now < suppressLocalUntil) {
        lastSnapshot = status;
        lastPollTime = now;
        return;
      }

      const dtSec = Math.max(0, (now - lastPollTime) / 1000);
      const expectedPos =
        lastSnapshot.state === 'playing'
          ? lastSnapshot.positionSec + dtSec * lastSnapshot.rate
          : lastSnapshot.positionSec;

      let emittedAction = null;

      if (status.mediaTitle !== lastSnapshot.mediaTitle && status.mediaTitle) {
        emittedAction = 'media';
      } else if (status.state !== lastSnapshot.state && (status.state === 'playing' || status.state === 'paused')) {
        emittedAction = status.state === 'playing' ? 'play' : 'pause';
      } else if (
        status.state !== 'stopped' &&
        Math.abs(status.positionSec - expectedPos) >= seekThresholdSec
      ) {
        emittedAction = 'seek';
      } else if (now - lastHeartbeatAt >= heartbeatMs) {
        emittedAction = 'heartbeat';
      }

      if (emittedAction) {
        if (emittedAction !== 'heartbeat') {
          onLog(`Local VLC ${emittedAction.toUpperCase()} at ${status.positionSec}s`);
        }
        lastHeartbeatAt = now;
        socket.emit('vlc:event', {
          action: emittedAction,
          ...status,
          seq: ++seq,
        });
      }

      lastSnapshot = status;
      lastPollTime = now;
    } catch (err) {
      if (vlcReachable) {
        vlcReachable = false;
        onLog(`Waiting for VLC (${err.message})...`);
      }
    } finally {
      polling = false;
    }
  }

  function start() {
    socket.on('vlc:sync', applyRemoteSync);
    void pollOnce();
    timer = setInterval(() => {
      void pollOnce();
    }, pollMs);
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    socket.off('vlc:sync', applyRemoteSync);
  }

  return {
    start,
    stop,
    pollOnce,
    applyRemoteSync,
  };
}
