import { Server } from 'socket.io';
import { config } from './config.js';
import { extractTokenFromHeaders } from './middleware/auth.js';
import { verifySessionToken, verifyVlcBridgeToken } from './security.js';

export function setupSocketServer(httpServer, store) {
  const io = new Server(httpServer, {
    maxHttpBufferSize: 2 * 1024 * 1024,
    cors: {
      origin: config.clientOrigins,
      credentials: true,
    },
  });

  // Map<userId, Set<socketId>>
  const userSockets = new Map();
  // Map<userId, Set<socketId>>
  const vlcBridgeSockets = new Map();
  // Map<roomId, Map<userId, { micOn: boolean, muted: boolean }>>
  const voiceStates = new Map();
  // Map<roomId, Map<userId, object>>
  const vlcStates = new Map();
  // Map<roomId, { hostUserId: string, streamId: string, title: string, fileSize: number, mimeType: string, updatedAt: number }>
  const streamOffers = new Map();

  function clearUserStreamOffer(roomId, userId) {
    if (!roomId) return;
    const active = streamOffers.get(roomId);
    if (!active || active.hostUserId !== userId) return;
    streamOffers.delete(roomId);
    io.to(`room:${roomId}`).emit('stream:stopped', {
      roomId,
      streamId: active.streamId,
      hostUserId: userId,
    });
  }

  function getRoomVlcStateObject(roomId) {
    const map = vlcStates.get(roomId);
    if (!map) return {};
    return Object.fromEntries(map.entries());
  }

  function clearUserVlcState(roomId, userId) {
    if (!roomId) return;
    const map = vlcStates.get(roomId);
    if (!map || !map.has(userId)) return;
    map.delete(userId);
    if (map.size === 0) {
      vlcStates.delete(roomId);
    }
    io.to(`room:${roomId}`).emit('vlc:room_state', {
      roomId,
      bridges: getRoomVlcStateObject(roomId),
    });
  }

  function disconnectUserVlcBridges(userId, roomId) {
    const sockets = vlcBridgeSockets.get(userId);
    if (sockets) {
      for (const socketId of [...sockets]) {
        const sock = io.sockets.sockets.get(socketId);
        sock?.disconnect(true);
      }
      vlcBridgeSockets.delete(userId);
    }
    clearUserVlcState(roomId, userId);
  }

  function getRoomVoiceStateObject(roomId) {
    const map = voiceStates.get(roomId);
    if (!map) return {};
    return Object.fromEntries(map.entries());
  }

  function clearUserVoiceState(roomId, userId) {
    if (!roomId) return;
    const map = voiceStates.get(roomId);
    if (!map || !map.has(userId)) return;
    map.delete(userId);
    if (map.size === 0) {
      voiceStates.delete(roomId);
    }
    io.to(`room:${roomId}`).emit('voice:room_state', {
      roomId,
      states: getRoomVoiceStateObject(roomId),
    });
  }

  function getOnlineUserIds() {
    return new Set(userSockets.keys());
  }

  function emitSnapshotToUser(userId) {
    const sockets = userSockets.get(userId);
    if (!sockets || sockets.size === 0) return;
    const room = store.getRoomSnapshotForUser(userId, getOnlineUserIds());
    for (const socketId of sockets) {
      io.to(socketId).emit('room:updated', { room });
    }
  }

  function broadcastRoomUpdate(roomId) {
    if (!roomId) return;
    const memberIds = store.getRoomMemberIds(roomId);
    for (const memberId of memberIds) {
      emitSnapshotToUser(memberId);
    }
  }

  function syncUserRoomMembership(userId, roomId) {
    const sockets = userSockets.get(userId);
    if (!sockets) return;
    for (const socketId of sockets) {
      const sock = io.sockets.sockets.get(socketId);
      if (!sock) continue;
      for (const joined of sock.rooms) {
        if (joined.startsWith('room:')) {
          sock.leave(joined);
        }
      }
      if (roomId) {
        sock.join(`room:${roomId}`);
      }
    }
  }

  function detachUserFromRoom(userId, previousRoomId) {
    clearUserVoiceState(previousRoomId, userId);
    clearUserStreamOffer(previousRoomId, userId);
    disconnectUserVlcBridges(userId, previousRoomId);
    const sockets = userSockets.get(userId);
    if (!sockets) return;
    for (const socketId of sockets) {
      const sock = io.sockets.sockets.get(socketId);
      if (!sock) continue;
      if (previousRoomId) {
        sock.leave(`room:${previousRoomId}`);
      }
      sock.emit('room:updated', { room: null });
    }
  }

  io.use((socket, next) => {
    const bridgeToken = socket.handshake.auth?.bridgeToken;
    if (typeof bridgeToken === 'string' && bridgeToken.length > 0) {
      const bridgePayload = verifyVlcBridgeToken(bridgeToken);
      if (!bridgePayload?.sub || !bridgePayload?.roomId) {
        return next(new Error('Unauthorized: invalid VLC bridge token'));
      }
      const user = store.findUserById(bridgePayload.sub);
      if (!user) {
        return next(new Error('Unauthorized: account not found'));
      }
      const currentRoomId = store.getUserRoomId(user.id);
      if (!currentRoomId || currentRoomId !== bridgePayload.roomId) {
        return next(new Error('Unauthorized: room membership changed'));
      }
      socket.data.user = user;
      socket.data.clientType = 'vlc_bridge';
      socket.data.bridgeRoomId = currentRoomId;
      socket.data.deviceId = bridgePayload.deviceId || socket.id;
      socket.data.deviceName = bridgePayload.deviceName || 'Windows VLC';
      return next();
    }

    const webToken =
      typeof socket.handshake.auth?.webToken === 'string' && socket.handshake.auth.webToken.length > 0
        ? socket.handshake.auth.webToken
        : null;
    const token = webToken || extractTokenFromHeaders(socket.handshake.headers);
    if (!token) {
      return next(new Error('Unauthorized: missing session'));
    }
    const payload = verifySessionToken(token);
    if (!payload?.sub) {
      return next(new Error('Unauthorized: invalid session'));
    }
    const user = store.findUserById(payload.sub);
    if (!user) {
      return next(new Error('Unauthorized: account not found'));
    }
    socket.data.user = user;
    socket.data.clientType = 'web';
    return next();
  });

  io.on('connection', (socket) => {
    const user = socket.data.user;

    if (socket.data.clientType === 'vlc_bridge') {
      const bridgeRoomId = socket.data.bridgeRoomId;
      if (!vlcBridgeSockets.has(user.id)) {
        vlcBridgeSockets.set(user.id, new Set());
      }
      vlcBridgeSockets.get(user.id).add(socket.id);
      socket.join(`room:${bridgeRoomId}`);

      if (!vlcStates.has(bridgeRoomId)) {
        vlcStates.set(bridgeRoomId, new Map());
      }
      vlcStates.get(bridgeRoomId).set(user.id, {
        connected: true,
        deviceId: socket.data.deviceId,
        deviceName: socket.data.deviceName,
        state: 'stopped',
        positionSec: 0,
        durationSec: 0,
        mediaTitle: '',
        updatedAt: Date.now(),
      });

      io.to(`room:${bridgeRoomId}`).emit('vlc:room_state', {
        roomId: bridgeRoomId,
        bridges: getRoomVlcStateObject(bridgeRoomId),
      });
    } else {
      if (!userSockets.has(user.id)) {
        userSockets.set(user.id, new Set());
      }
      userSockets.get(user.id).add(socket.id);
      store.touchUserLastSeen(user.id);

      const roomId = store.getUserRoomId(user.id);
      if (roomId) {
        socket.join(`room:${roomId}`);
        const delivered = store.markRoomMessagesDelivered(roomId, user.id);
        if (delivered.messageIds.length > 0) {
          io.to(`room:${roomId}`).emit('chat:delivered', {
            roomId,
            messageIds: delivered.messageIds,
            deliveredAt: delivered.deliveredAt,
          });
        }
        socket.emit('voice:room_state', {
          roomId,
          states: getRoomVoiceStateObject(roomId),
        });
        socket.emit('vlc:room_state', {
          roomId,
          bridges: getRoomVlcStateObject(roomId),
        });
        const activeStream = streamOffers.get(roomId);
        if (activeStream) {
          socket.emit('stream:offer', activeStream);
        }
        broadcastRoomUpdate(roomId);
      } else {
        emitSnapshotToUser(user.id);
      }
    }

    socket.on('chat:send', (payload, ack) => {
      try {
        const currentRoomId = store.getUserRoomId(user.id);
        if (!currentRoomId) {
          ack?.({ ok: false, error: 'Not in a private room.' });
          return;
        }
        const rawBody = typeof payload?.body === 'string' ? payload.body.trim() : '';
        if (!rawBody || rawBody.length > 2000) {
          ack?.({ ok: false, error: 'Message must be between 1 and 2000 characters.' });
          return;
        }
        const kind = payload?.kind === 'goodnight' ? 'goodnight' : 'text';
        const memberIds = store.getRoomMemberIds(currentRoomId);
        const partnerId = memberIds.find((id) => id !== user.id);
        const deliveredAt = partnerId && userSockets.has(partnerId) ? new Date().toISOString() : null;

        const message = store.createMessage(user.id, { body: rawBody, kind, deliveredAt });
        io.to(`room:${currentRoomId}`).emit('chat:message', {
          message,
          clientTempId: payload?.clientTempId || null,
        });
        ack?.({ ok: true, message });
      } catch (err) {
        ack?.({ ok: false, error: err?.message || 'Failed to send message.' });
      }
    });

    socket.on('chat:mark_read', () => {
      const currentRoomId = store.getUserRoomId(user.id);
      if (!currentRoomId) return;
      const result = store.markRoomMessagesRead(currentRoomId, user.id);
      if (result.messageIds.length > 0) {
        io.to(`room:${currentRoomId}`).emit('chat:read', {
          roomId: currentRoomId,
          readerId: user.id,
          messageIds: result.messageIds,
          readAt: result.readAt,
        });
      }
    });

    socket.on('chat:typing', (payload) => {
      const currentRoomId = store.getUserRoomId(user.id);
      if (!currentRoomId) return;
      socket.to(`room:${currentRoomId}`).emit('chat:typing', {
        userId: user.id,
        isTyping: Boolean(payload?.isTyping),
      });
    });

    socket.on('voice:request_state', () => {
      const currentRoomId = store.getUserRoomId(user.id);
      if (!currentRoomId) return;
      socket.emit('voice:room_state', {
        roomId: currentRoomId,
        states: getRoomVoiceStateObject(currentRoomId),
      });
    });

    socket.on('voice:state', (payload) => {
      const currentRoomId = store.getUserRoomId(user.id);
      if (!currentRoomId) return;
      if (!voiceStates.has(currentRoomId)) {
        voiceStates.set(currentRoomId, new Map());
      }
      const micOn = Boolean(payload?.micOn);
      const muted = micOn ? Boolean(payload?.muted) : false;
      voiceStates.get(currentRoomId).set(user.id, { micOn, muted });
      io.to(`room:${currentRoomId}`).emit('voice:room_state', {
        roomId: currentRoomId,
        states: getRoomVoiceStateObject(currentRoomId),
      });
    });

    socket.on('voice:signal', (payload) => {
      const currentRoomId = store.getUserRoomId(user.id);
      if (!currentRoomId) return;
      const toUserId = payload?.toUserId;
      if (!toUserId || toUserId === user.id) return;

      const memberIds = store.getRoomMemberIds(currentRoomId);
      if (!memberIds.includes(toUserId)) return;

      const targetSockets = userSockets.get(toUserId);
      if (!targetSockets || targetSockets.size === 0) return;

      for (const targetSocketId of targetSockets) {
        io.to(targetSocketId).emit('voice:signal', {
          fromUserId: user.id,
          description: payload?.description || null,
          candidate: payload?.candidate || null,
        });
      }
    });

    socket.on('movie:load', (payload, ack) => {
      try {
        const currentRoomId = store.getUserRoomId(user.id);
        if (!currentRoomId) {
          ack?.({ ok: false, error: 'Not in a private room.' });
          return;
        }
        const allowedTypes = new Set(['url', 'local', 'watchparty', 'vlc']);
        const sourceType = allowedTypes.has(payload?.sourceType) ? payload.sourceType : 'url';
        const rawUrl = typeof payload?.mediaUrl === 'string' ? payload.mediaUrl.trim() : '';

        if (sourceType === 'url' && rawUrl) {
          let parsedUrl;
          try {
            parsedUrl = new URL(rawUrl);
          } catch {
            ack?.({ ok: false, error: 'Please enter a valid http:// or https:// video URL.' });
            return;
          }
          if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
            ack?.({ ok: false, error: 'Only http:// and https:// video URLs are allowed.' });
            return;
          }
        }

        const title = typeof payload?.title === 'string' && payload.title.trim()
          ? payload.title.trim().slice(0, 140)
          : 'Shared Movie';
        const durationSec = Math.max(0, Number(payload?.durationSec) || 0);

        const playback = store.upsertRoomPlayback(currentRoomId, user.id, {
          title,
          sourceType,
          mediaUrl: sourceType === 'url' ? rawUrl : '',
          status: 'paused',
          positionSec: 0,
          durationSec,
          playbackRate: 1,
        });

        io.to(`room:${currentRoomId}`).emit('movie:state', {
          playback,
          originUserId: user.id,
          serverTimestamp: Date.now(),
        });
        ack?.({ ok: true, playback });
      } catch (err) {
        ack?.({ ok: false, error: err?.message || 'Failed to load movie.' });
      }
    });

    socket.on('movie:control', (payload, ack) => {
      try {
        const currentRoomId = store.getUserRoomId(user.id);
        if (!currentRoomId) {
          ack?.({ ok: false, error: 'Not in a private room.' });
          return;
        }
        const action = payload?.action;
        if (!['play', 'pause', 'seek', 'resync'].includes(action)) {
          ack?.({ ok: false, error: 'Unsupported playback action.' });
          return;
        }

        const positionSec = Math.max(0, Number(payload?.positionSec) || 0);
        const durationSec = payload?.durationSec !== undefined ? Math.max(0, Number(payload.durationSec) || 0) : undefined;
        const playbackRate = payload?.playbackRate !== undefined ? Number(payload.playbackRate) || 1 : undefined;
        const current = store.getRoomPlayback(currentRoomId);
        const nextStatus =
          action === 'play'
            ? 'playing'
            : action === 'pause'
              ? 'paused'
              : current.status === 'idle'
                ? 'paused'
                : current.status;

        const playback = store.upsertRoomPlayback(currentRoomId, user.id, {
          status: nextStatus,
          positionSec,
          durationSec,
          playbackRate,
        });

        const serverTimestamp = Date.now();
        io.to(`room:${currentRoomId}`).emit('movie:control', {
          playback,
          action,
          originUserId: user.id,
          seq: Number(payload?.seq || 0),
          serverTimestamp,
        });

        // Cross-sync: forward Movie Room Play/Pause/Seek to any paired Windows VLC bridge
        if (vlcStates.has(currentRoomId)) {
          io.to(`room:${currentRoomId}`).emit('vlc:sync', {
            originUserId: user.id,
            originDeviceId: 'movie-room-ui',
            action,
            state: nextStatus === 'playing' ? 'playing' : 'paused',
            positionSec,
            durationSec: playback.durationSec,
            rate: playback.playbackRate,
            mediaTitle: playback.title,
            seq: Number(payload?.seq || 0),
            serverTimestamp,
          });
        }

        ack?.({ ok: true, playback });
      } catch (err) {
        ack?.({ ok: false, error: err?.message || 'Playback sync failed.' });
      }
    });

    socket.on('movie:heartbeat', (payload) => {
      const currentRoomId = store.getUserRoomId(user.id);
      if (!currentRoomId) return;
      const positionSec = Math.max(0, Number(payload?.positionSec) || 0);
      const durationSec = Math.max(0, Number(payload?.durationSec) || 0);
      const status = payload?.status === 'playing' ? 'playing' : 'paused';
      const timestamp = Date.now();

      socket.to(`room:${currentRoomId}`).emit('movie:partner_progress', {
        userId: user.id,
        positionSec,
        durationSec,
        status,
        timestamp,
      });

      if (vlcStates.has(currentRoomId)) {
        socket.to(`room:${currentRoomId}`).emit('vlc:sync', {
          originUserId: user.id,
          originDeviceId: 'movie-room-ui',
          action: 'heartbeat',
          state: status,
          positionSec,
          durationSec,
          rate: 1,
          mediaTitle: '',
          seq: 0,
          serverTimestamp: timestamp,
        });
      }
    });

    socket.on('movie:countdown', (payload) => {
      const currentRoomId = store.getUserRoomId(user.id);
      if (!currentRoomId) return;
      const seconds = Math.min(10, Math.max(3, Number(payload?.seconds) || 3));
      io.to(`room:${currentRoomId}`).emit('movie:countdown', {
        originUserId: user.id,
        seconds,
        startAtMs: Date.now() + seconds * 1000,
      });
    });

    socket.on('vlc:request_state', () => {
      const currentRoomId = store.getUserRoomId(user.id);
      if (!currentRoomId) return;
      socket.emit('vlc:room_state', {
        roomId: currentRoomId,
        bridges: getRoomVlcStateObject(currentRoomId),
      });
    });

    socket.on('vlc:event', (payload) => {
      const isBridge = socket.data.clientType === 'vlc_bridge';
      const isAndroidLibVlc = socket.data.clientType === 'web' && payload?.source === 'android_libvlc';
      if (!isBridge && !isAndroidLibVlc) return;
      const currentRoomId = store.getUserRoomId(user.id);
      if (!currentRoomId) return;
      if (isBridge && currentRoomId !== socket.data.bridgeRoomId) return;

      if (payload?.action === 'closed') {
        clearUserVlcState(currentRoomId, user.id);
        return;
      }

      const action = ['play', 'pause', 'seek', 'heartbeat', 'resync', 'media'].includes(payload?.action)
        ? payload.action
        : 'heartbeat';
      const state = ['playing', 'paused', 'stopped'].includes(payload?.state) ? payload.state : 'paused';
      const positionSec = Math.max(0, Number(payload?.positionSec) || 0);
      const durationSec = Math.max(0, Number(payload?.durationSec) || 0);
      const rate = Math.max(0.25, Math.min(4, Number(payload?.rate) || 1));
      const mediaTitle = typeof payload?.mediaTitle === 'string' ? payload.mediaTitle.trim().slice(0, 140) : '';
      const serverTimestamp = Date.now();
      const deviceId = isBridge ? socket.data.deviceId : `android-libvlc-${user.id}`;
      const deviceName = isBridge ? socket.data.deviceName : 'Android LibVLC';

      if (!vlcStates.has(currentRoomId)) {
        vlcStates.set(currentRoomId, new Map());
      }
      vlcStates.get(currentRoomId).set(user.id, {
        connected: true,
        deviceId,
        deviceName,
        state,
        positionSec,
        durationSec,
        mediaTitle,
        updatedAt: serverTimestamp,
      });

      io.to(`room:${currentRoomId}`).emit('vlc:room_state', {
        roomId: currentRoomId,
        bridges: getRoomVlcStateObject(currentRoomId),
      });

      io.to(`room:${currentRoomId}`).emit('vlc:sync', {
        originUserId: user.id,
        originDeviceId: deviceId,
        action,
        state,
        positionSec,
        durationSec,
        rate,
        mediaTitle,
        seq: Number(payload?.seq || 0),
        serverTimestamp,
      });

      if (['play', 'pause', 'seek', 'resync'].includes(action)) {
        const playback = store.upsertRoomPlayback(currentRoomId, user.id, {
          title: mediaTitle || undefined,
          sourceType: 'vlc',
          status: state === 'playing' ? 'playing' : 'paused',
          positionSec,
          durationSec,
          playbackRate: rate,
        });
        io.to(`room:${currentRoomId}`).emit('movie:control', {
          playback,
          action: action === 'resync' ? 'resync' : action,
          originUserId: user.id,
          seq: Number(payload?.seq || 0),
          serverTimestamp,
        });
      } else if (action === 'heartbeat') {
        socket.to(`room:${currentRoomId}`).emit('movie:partner_progress', {
          userId: user.id,
          positionSec,
          durationSec,
          status: state === 'playing' ? 'playing' : 'paused',
          timestamp: serverTimestamp,
        });
      }
    });

    socket.on('vlc:command', (payload) => {
      if (socket.data.clientType !== 'web') return;
      const currentRoomId = store.getUserRoomId(user.id);
      if (!currentRoomId) return;
      const action = ['play', 'pause', 'seek', 'resync'].includes(payload?.action)
        ? payload.action
        : 'resync';

      let targetPos = Math.max(0, Number(payload?.positionSec) || 0);
      const roomVlc = vlcStates.get(currentRoomId);
      const selfVlc = roomVlc?.get(user.id);
      const partnerVlc = [...(roomVlc?.entries() || [])].find(([uid]) => uid !== user.id)?.[1];

      if (action === 'resync' && payload?.positionSec === undefined) {
        targetPos = selfVlc?.positionSec ?? partnerVlc?.positionSec ?? 0;
      }

      const nextState =
        action === 'play'
          ? 'playing'
          : action === 'pause'
            ? 'paused'
            : selfVlc?.state === 'playing' || partnerVlc?.state === 'playing'
              ? 'playing'
              : 'paused';

      const serverTimestamp = Date.now();
      io.to(`room:${currentRoomId}`).emit('vlc:sync', {
        originUserId: user.id,
        originDeviceId: 'web-ui',
        action,
        state: nextState,
        positionSec: targetPos,
        durationSec: selfVlc?.durationSec || partnerVlc?.durationSec || 0,
        rate: 1,
        mediaTitle: selfVlc?.mediaTitle || partnerVlc?.mediaTitle || '',
        seq: Number(payload?.seq || 0),
        serverTimestamp,
      });
    });

    // Direct 1-Phone Live Movie Streaming (P2P WebRTC DataChannel signaling + room-scoped chunk relay fallback)
    socket.on('stream:offer', (payload, ack) => {
      const currentRoomId = store.getUserRoomId(user.id);
      if (!currentRoomId) {
        ack?.({ ok: false, error: 'Not in a private room.' });
        return;
      }
      const streamId = typeof payload?.streamId === 'string' ? payload.streamId.trim().slice(0, 80) : '';
      const fileSize = Math.max(0, Number(payload?.fileSize) || 0);
      if (!streamId || fileSize <= 0) {
        ack?.({ ok: false, error: 'Invalid stream metadata.' });
        return;
      }
      const offer = {
        roomId: currentRoomId,
        hostUserId: user.id,
        streamId,
        title: typeof payload?.title === 'string' && payload.title.trim() ? payload.title.trim().slice(0, 140) : 'Shared Movie',
        fileSize,
        mimeType: typeof payload?.mimeType === 'string' && payload.mimeType.trim() ? payload.mimeType.trim().slice(0, 80) : 'video/mp4',
        updatedAt: Date.now(),
      };
      streamOffers.set(currentRoomId, offer);
      socket.to(`room:${currentRoomId}`).emit('stream:offer', offer);
      ack?.({ ok: true, offer });
    });

    socket.on('stream:stop', () => {
      const currentRoomId = store.getUserRoomId(user.id);
      if (!currentRoomId) return;
      clearUserStreamOffer(currentRoomId, user.id);
    });

    socket.on('stream:request_offer', () => {
      const currentRoomId = store.getUserRoomId(user.id);
      if (!currentRoomId) return;
      socket.emit('stream:offer', streamOffers.get(currentRoomId) || null);
    });

    socket.on('stream:signal', (payload) => {
      const currentRoomId = store.getUserRoomId(user.id);
      if (!currentRoomId) return;
      const toUserId = payload?.toUserId;
      if (!toUserId || toUserId === user.id) return;
      const memberIds = store.getRoomMemberIds(currentRoomId);
      if (!memberIds.includes(toUserId)) return;
      const targetSockets = userSockets.get(toUserId);
      if (!targetSockets || targetSockets.size === 0) return;
      for (const targetSocketId of targetSockets) {
        io.to(targetSocketId).emit('stream:signal', {
          fromUserId: user.id,
          streamId: payload?.streamId || null,
          description: payload?.description || null,
          candidate: payload?.candidate || null,
        });
      }
    });

    socket.on('stream:chunk_req', (payload) => {
      const currentRoomId = store.getUserRoomId(user.id);
      if (!currentRoomId) return;
      const toUserId = payload?.toUserId;
      if (!toUserId || toUserId === user.id) return;
      const memberIds = store.getRoomMemberIds(currentRoomId);
      if (!memberIds.includes(toUserId)) return;
      const targetSockets = userSockets.get(toUserId);
      if (!targetSockets || targetSockets.size === 0) return;
      for (const targetSocketId of targetSockets) {
        io.to(targetSocketId).emit('stream:chunk_req', {
          fromUserId: user.id,
          streamId: payload?.streamId || '',
          reqId: payload?.reqId || '',
          offset: Math.max(0, Number(payload?.offset) || 0),
          length: Math.min(262144, Math.max(1, Number(payload?.length) || 0)),
        });
      }
    });

    socket.on('stream:chunk_res', (payload) => {
      const currentRoomId = store.getUserRoomId(user.id);
      if (!currentRoomId) return;
      const toUserId = payload?.toUserId;
      if (!toUserId || toUserId === user.id) return;
      const memberIds = store.getRoomMemberIds(currentRoomId);
      if (!memberIds.includes(toUserId)) return;
      const targetSockets = userSockets.get(toUserId);
      if (!targetSockets || targetSockets.size === 0) return;
      for (const targetSocketId of targetSockets) {
        io.to(targetSocketId).emit('stream:chunk_res', {
          fromUserId: user.id,
          streamId: payload?.streamId || '',
          reqId: payload?.reqId || '',
          data: payload?.data || null,
          error: payload?.error || null,
        });
      }
    });

    socket.on('disconnect', () => {
      if (socket.data.clientType === 'vlc_bridge') {
        const set = vlcBridgeSockets.get(user.id);
        if (set) {
          set.delete(socket.id);
          if (set.size === 0) {
            vlcBridgeSockets.delete(user.id);
            clearUserVlcState(socket.data.bridgeRoomId, user.id);
          }
        }
        return;
      }

      const set = userSockets.get(user.id);
      if (set) {
        set.delete(socket.id);
        if (set.size === 0) {
          userSockets.delete(user.id);
        }
      }
      store.touchUserLastSeen(user.id);
      const currentRoomId = store.getUserRoomId(user.id);
      if (currentRoomId) {
        if (!userSockets.has(user.id)) {
          clearUserVoiceState(currentRoomId, user.id);
          clearUserStreamOffer(currentRoomId, user.id);
        }
        broadcastRoomUpdate(currentRoomId);
      }
    });
  });

  return {
    io,
    presence: {
      getOnlineUserIds,
      broadcastRoomUpdate,
      syncUserRoomMembership,
      detachUserFromRoom,
      getRoomVlcStateObject,
      disconnectUserVlcBridges,
    },
  };
}
