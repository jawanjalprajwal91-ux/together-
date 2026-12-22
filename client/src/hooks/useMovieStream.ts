import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { api } from '../api';
import { isCapacitorNative } from '../utils/serverConfig';
import { TogetherLibVlc } from '../utils/togetherLibVlc';
import type { RoomMember } from '../types';

const BLOCK_SIZE = 49152; // 48 KB: cleanly below WebRTC 64 KB SCTP message cap
const MAX_CACHE_BLOCKS = 180; // ~8.8 MB sliding lookahead cache in RAM
const PREFETCH_AHEAD = 6; // prefetch ~294 KB ahead of playback cursor

export interface RemoteStreamOffer {
  roomId: string;
  hostUserId: string;
  streamId: string;
  title: string;
  fileSize: number;
  mimeType: string;
  updatedAt: number;
}

interface UseMovieStreamOptions {
  socket: Socket | null;
  userId: string;
  partner?: RoomMember;
  onAutoWatchTriggered?: () => void;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  if (!b64) return new Uint8Array(0);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function useMovieStream({
  socket,
  userId,
  partner,
  onAutoWatchTriggered,
}: UseMovieStreamOptions) {
  const isNativeAndroid = isCapacitorNative();
  const [hostStream, setHostStream] = useState<{ streamId: string; title: string; fileSize: number } | null>(null);
  const [remoteStream, setRemoteStream] = useState<RemoteStreamOffer | null>(null);
  const [streamStatus, setStreamStatus] = useState<'idle' | 'p2p' | 'relay'>('idle');

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const hostStreamRef = useRef(hostStream);
  hostStreamRef.current = hostStream;
  const remoteStreamRef = useRef(remoteStream);
  remoteStreamRef.current = remoteStream;
  const partnerRef = useRef(partner);
  partnerRef.current = partner;
  const onAutoWatchRef = useRef(onAutoWatchTriggered);
  onAutoWatchRef.current = onAutoWatchTriggered;

  // Pending chunk promises (reqId -> resolver)
  const pendingReqsRef = useRef<Map<string, (b64: string) => void>>(new Map());
  // Block cache for prefetching (`streamId:offset` -> dataBase64)
  const cacheRef = useRef<Map<string, string>>(new Map());
  const inflightPrefetchRef = useRef<Set<string>>(new Set());

  const closePeerConnection = useCallback(() => {
    if (dcRef.current) {
      try { dcRef.current.close(); } catch { /* ignore */ }
      dcRef.current = null;
    }
    if (pcRef.current) {
      try { pcRef.current.close(); } catch { /* ignore */ }
      pcRef.current = null;
    }
    setStreamStatus('idle');
  }, []);

  const cacheSet = useCallback((key: string, val: string) => {
    const cache = cacheRef.current;
    if (cache.has(key)) cache.delete(key);
    cache.set(key, val);
    while (cache.size > MAX_CACHE_BLOCKS) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
      else break;
    }
  }, []);

  const fetchChunkFromHost = useCallback(
    (streamId: string, hostUserId: string, offset: number, length: number): Promise<string> => {
      return new Promise((resolve) => {
        const reqId = `c_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
        const timer = window.setTimeout(() => {
          pendingReqsRef.current.delete(reqId);
          resolve('');
        }, 12000);

        pendingReqsRef.current.set(reqId, (dataB64) => {
          window.clearTimeout(timer);
          pendingReqsRef.current.delete(reqId);
          resolve(dataB64);
        });

        const dc = dcRef.current;
        if (dc && dc.readyState === 'open') {
          try {
            dc.send(JSON.stringify({ t: 'req', streamId, reqId, offset, length }));
            return;
          } catch {
            // Fall through to Socket.IO relay
          }
        }

        if (socket?.connected) {
          socket.emit('stream:chunk_req', {
            toUserId: hostUserId,
            streamId,
            reqId,
            offset,
            length,
          });
        } else {
          window.clearTimeout(timer);
          pendingReqsRef.current.delete(reqId);
          resolve('');
        }
      });
    },
    [socket]
  );

  const prefetchBlocks = useCallback(
    (offer: RemoteStreamOffer, startOffset: number) => {
      const base = Math.floor(startOffset / BLOCK_SIZE) * BLOCK_SIZE;
      for (let i = 1; i <= PREFETCH_AHEAD; i += 1) {
        const nextOff = base + i * BLOCK_SIZE;
        if (nextOff >= offer.fileSize) break;
        const key = `${offer.streamId}:${nextOff}`;
        if (cacheRef.current.has(key) || inflightPrefetchRef.current.has(key)) continue;
        inflightPrefetchRef.current.add(key);
        const len = Math.min(BLOCK_SIZE, offer.fileSize - nextOff);
        void fetchChunkFromHost(offer.streamId, offer.hostUserId, nextOff, len).then((b64) => {
          inflightPrefetchRef.current.delete(key);
          if (b64 && remoteStreamRef.current?.streamId === offer.streamId) {
            cacheSet(key, b64);
          }
        });
      }
    },
    [fetchChunkFromHost, cacheSet]
  );

  const attachDataChannelHandlers = useCallback(
    (dc: RTCDataChannel) => {
      dc.binaryType = 'arraybuffer';
      dc.onopen = () => setStreamStatus('p2p');
      dc.onclose = () => {
        if (remoteStreamRef.current || hostStreamRef.current) setStreamStatus('relay');
      };
      dc.onmessage = async (evt) => {
        // Host receives JSON request from partner
        if (typeof evt.data === 'string') {
          try {
            const msg = JSON.parse(evt.data) as {
              t: string;
              streamId: string;
              reqId: string;
              offset: number;
              length: number;
            };
            if (msg.t !== 'req' || !hostStreamRef.current || hostStreamRef.current.streamId !== msg.streamId) {
              return;
            }
            const chunk = await TogetherLibVlc.readMediaChunk({
              offset: msg.offset,
              length: msg.length,
            });
            const rawBytes = base64ToUint8(chunk.dataBase64);
            const reqBytes = new TextEncoder().encode(msg.reqId.slice(0, 36).padEnd(36, ' '));
            const packet = new Uint8Array(36 + rawBytes.length);
            packet.set(reqBytes, 0);
            packet.set(rawBytes, 36);
            if (dc.readyState === 'open') {
              dc.send(packet.buffer);
            }
          } catch {
            // ignore bad packet
          }
          return;
        }

        // Partner receives binary packet: [36B reqId][payload]
        if (evt.data instanceof ArrayBuffer) {
          const view = new Uint8Array(evt.data);
          if (view.length < 36) return;
          const reqId = new TextDecoder().decode(view.subarray(0, 36)).trim();
          const payload = view.subarray(36);
          const resolver = pendingReqsRef.current.get(reqId);
          if (resolver) {
            resolver(uint8ToBase64(payload));
          }
        }
      };
    },
    []
  );

  const createStreamPeerConnection = useCallback(
    async (targetUserId: string, streamId: string) => {
      closePeerConnection();
      const { iceServers } = await api.getIceServers().catch(() => ({
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
      }));
      const pc = new RTCPeerConnection({ iceServers });
      pcRef.current = pc;

      pc.onicecandidate = (event) => {
        if (event.candidate && socket?.connected) {
          socket.emit('stream:signal', {
            toUserId: targetUserId,
            streamId,
            candidate: event.candidate.toJSON(),
          });
        }
      };

      pc.ondatachannel = (event) => {
        dcRef.current = event.channel;
        attachDataChannelHandlers(event.channel);
      };

      return pc;
    },
    [closePeerConnection, socket, attachDataChannelHandlers]
  );

  // Host starts streaming local Android file to room
  const startHostStream = useCallback(
    async (meta: { title: string; fileSize: number; mimeType: string }) => {
      if (!socket?.connected || meta.fileSize <= 0) return null;
      const streamId = `s_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      cacheRef.current.clear();
      setRemoteStream(null);
      setHostStream({ streamId, title: meta.title, fileSize: meta.fileSize });
      setStreamStatus('relay');

      socket.emit('stream:offer', {
        streamId,
        title: meta.title,
        fileSize: meta.fileSize,
        mimeType: meta.mimeType,
      });

      return streamId;
    },
    [socket]
  );

  const stopHostStream = useCallback(() => {
    setHostStream(null);
    closePeerConnection();
    socket?.emit('stream:stop');
  }, [closePeerConnection, socket]);

  const stopRemotePlayback = useCallback(async () => {
    setRemoteStream(null);
    cacheRef.current.clear();
    for (const [, res] of pendingReqsRef.current) res('');
    pendingReqsRef.current.clear();
    closePeerConnection();
    if (isNativeAndroid) {
      await TogetherLibVlc.stopRemoteStream().catch(() => undefined);
    }
  }, [closePeerConnection, isNativeAndroid]);

  // Listen to Java loopback HTTP Range requests on Partner Android phone
  useEffect(() => {
    if (!isNativeAndroid) return;
    let handle: { remove: () => Promise<void> } | null = null;
    void TogetherLibVlc.addListener('streamChunkRequest', async (req) => {
      const offer = remoteStreamRef.current;
      if (!offer || offer.streamId !== req.streamId) {
        await TogetherLibVlc.provideStreamChunk({ reqId: req.reqId, dataBase64: '' });
        return;
      }

      const key = `${req.streamId}:${req.offset}`;
      const cached = cacheRef.current.get(key);
      if (cached) {
        await TogetherLibVlc.provideStreamChunk({ reqId: req.reqId, dataBase64: cached });
        prefetchBlocks(offer, req.offset);
        return;
      }

      const b64 = await fetchChunkFromHost(req.streamId, offer.hostUserId, req.offset, req.length);
      if (b64 && req.offset % BLOCK_SIZE === 0) {
        cacheSet(key, b64);
      }
      await TogetherLibVlc.provideStreamChunk({ reqId: req.reqId, dataBase64: b64 });
      if (b64) {
        prefetchBlocks(offer, req.offset);
      }
    }).then((h) => {
      handle = h;
    });

    return () => {
      void handle?.remove();
    };
  }, [isNativeAndroid, fetchChunkFromHost, prefetchBlocks, cacheSet]);

  // Socket signaling & chunk relay listeners
  useEffect(() => {
    if (!socket) return;

    const handleOffer = async (offer: RemoteStreamOffer | null) => {
      if (!offer) return;
      if (offer.hostUserId === userId) return;

      // Ignore duplicate same-stream offer
      if (remoteStreamRef.current?.streamId === offer.streamId) return;

      cacheRef.current.clear();
      setHostStream(null);
      setRemoteStream(offer);
      setStreamStatus('relay');
      onAutoWatchRef.current?.();

      if (isNativeAndroid) {
        void TogetherLibVlc.startRemoteStream({
          streamId: offer.streamId,
          fileSize: offer.fileSize,
          mimeType: offer.mimeType,
          autoFullscreen: true,
        }).catch(() => undefined);
      }

      // Initiate P2P WebRTC DataChannel to Host
      try {
        const pc = await createStreamPeerConnection(offer.hostUserId, offer.streamId);
        const dc = pc.createDataChannel('movie-bytes', { ordered: true });
        dcRef.current = dc;
        attachDataChannelHandlers(dc);
        const sdpOffer = await pc.createOffer();
        await pc.setLocalDescription(sdpOffer);
        socket.emit('stream:signal', {
          toUserId: offer.hostUserId,
          streamId: offer.streamId,
          description: pc.localDescription?.toJSON(),
        });
      } catch {
        // Relay fallback remains active seamlessly
      }
    };

    const handleStopped = () => {
      void stopRemotePlayback();
    };

    const handleSignal = async (payload: {
      fromUserId: string;
      streamId?: string;
      description?: RTCSessionDescriptionInit;
      candidate?: RTCIceCandidateInit;
    }) => {
      try {
        let pc = pcRef.current;
        if (!pc && payload.description?.type === 'offer' && payload.streamId) {
          pc = await createStreamPeerConnection(payload.fromUserId, payload.streamId);
        }
        if (!pc) return;

        if (payload.description) {
          await pc.setRemoteDescription(new RTCSessionDescription(payload.description));
          if (payload.description.type === 'offer') {
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            socket.emit('stream:signal', {
              toUserId: payload.fromUserId,
              streamId: payload.streamId,
              description: pc.localDescription?.toJSON(),
            });
          }
        }
        if (payload.candidate) {
          await pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
        }
      } catch {
        // Socket relay fallback remains functional
      }
    };

    // Host receives Socket.IO chunk relay fallback request from Partner
    const handleChunkReq = async (payload: {
      fromUserId: string;
      streamId: string;
      reqId: string;
      offset: number;
      length: number;
    }) => {
      if (!hostStreamRef.current || hostStreamRef.current.streamId !== payload.streamId) {
        socket.emit('stream:chunk_res', {
          toUserId: payload.fromUserId,
          streamId: payload.streamId,
          reqId: payload.reqId,
          data: '',
          error: 'stream_closed',
        });
        return;
      }
      try {
        const res = await TogetherLibVlc.readMediaChunk({
          offset: payload.offset,
          length: payload.length,
        });
        socket.emit('stream:chunk_res', {
          toUserId: payload.fromUserId,
          streamId: payload.streamId,
          reqId: payload.reqId,
          data: res.dataBase64,
        });
      } catch {
        socket.emit('stream:chunk_res', {
          toUserId: payload.fromUserId,
          streamId: payload.streamId,
          reqId: payload.reqId,
          data: '',
          error: 'read_failed',
        });
      }
    };

    // Partner receives Socket.IO chunk relay fallback response from Host
    const handleChunkRes = (payload: {
      streamId: string;
      reqId: string;
      data?: string | ArrayBuffer;
    }) => {
      const resolver = pendingReqsRef.current.get(payload.reqId);
      if (!resolver) return;
      if (typeof payload.data === 'string') {
        resolver(payload.data);
      } else if (payload.data instanceof ArrayBuffer) {
        resolver(uint8ToBase64(new Uint8Array(payload.data)));
      } else {
        resolver('');
      }
    };

    socket.on('stream:offer', handleOffer);
    socket.on('stream:stopped', handleStopped);
    socket.on('stream:signal', handleSignal);
    socket.on('stream:chunk_req', handleChunkReq);
    socket.on('stream:chunk_res', handleChunkRes);
    socket.emit('stream:request_offer');

    return () => {
      socket.off('stream:offer', handleOffer);
      socket.off('stream:stopped', handleStopped);
      socket.off('stream:signal', handleSignal);
      socket.off('stream:chunk_req', handleChunkReq);
      socket.off('stream:chunk_res', handleChunkRes);
    };
  }, [
    socket,
    userId,
    isNativeAndroid,
    createStreamPeerConnection,
    attachDataChannelHandlers,
    stopRemotePlayback,
  ]);

  useEffect(() => {
    return () => {
      closePeerConnection();
    };
  }, [closePeerConnection]);

  return {
    hostStream,
    remoteStream,
    streamStatus,
    startHostStream,
    stopHostStream,
    stopRemotePlayback,
  };
}
