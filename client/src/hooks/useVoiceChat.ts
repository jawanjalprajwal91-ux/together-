import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { api } from '../api';
import type { RoomMember } from '../types';

export type VoiceConnectionState =
  | 'idle'
  | 'requesting_mic'
  | 'waiting_partner'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

export interface VoicePeerState {
  micOn: boolean;
  muted: boolean;
}

interface UseVoiceChatOptions {
  socket: Socket | null;
  userId: string;
  roomId: string;
  partner?: RoomMember;
}

function formatMicError(err: unknown): string {
  if (!window.isSecureContext) {
    return 'Microphone requires HTTPS (or localhost). On Android over Wi-Fi, open TOGETHER via HTTPS.';
  }
  const name = err && typeof err === 'object' && 'name' in err ? String((err as { name: string }).name) : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Microphone permission was denied. Allow mic access in your browser site settings and try again.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone was detected on this device.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Your microphone is currently in use by another application.';
  }
  return err instanceof Error ? err.message : 'Unable to start microphone.';
}

export function useVoiceChat({ socket, userId, roomId, partner }: UseVoiceChatOptions) {
  const [micOn, setMicOn] = useState(false);
  const [muted, setMuted] = useState(false);
  const [connectionState, setConnectionState] = useState<VoiceConnectionState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [partnerVoice, setPartnerVoice] = useState<VoicePeerState>({ micOn: false, muted: false });
  const [speakerVolume, setSpeakerVolumeState] = useState(1);
  const [localSpeaking, setLocalSpeaking] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const localSenderRef = useRef<RTCRtpSender | null>(null);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const makingOfferRef = useRef(false);
  const ignoreOfferRef = useRef(false);
  const reconnectTimerRef = useRef<number | null>(null);
  const micOnRef = useRef(false);
  const partnerVoiceRef = useRef<VoicePeerState>({ micOn: false, muted: false });
  const partnerRef = useRef<RoomMember | undefined>(partner);
  const iceServersRef = useRef<RTCIceServer[]>([{ urls: 'stun:stun.l.google.com:19302' }]);

  partnerRef.current = partner;

  const isPolite = partner ? userId < partner.id : true;

  const stopLocalMeter = useRef<(() => void) | null>(null);

  const startLocalMeter = useCallback((stream: MediaStream) => {
    stopLocalMeter.current?.();
    try {
      const AudioContextClass =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextClass) return;
      const ctx = new AudioContextClass();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      let rafId = 0;
      let lastCheck = 0;

      const tick = (now: number) => {
        if (now - lastCheck > 120) {
          lastCheck = now;
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i += 1) sum += data[i];
          const avg = sum / data.length;
          setLocalSpeaking(avg > 12);
        }
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);

      stopLocalMeter.current = () => {
        cancelAnimationFrame(rafId);
        src.disconnect();
        void ctx.close().catch(() => undefined);
        setLocalSpeaking(false);
      };
    } catch {
      // Visual meter is optional
    }
  }, []);

  const closePeerConnection = useCallback(() => {
    if (reconnectTimerRef.current) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.ontrack = null;
      pcRef.current.onnegotiationneeded = null;
      pcRef.current.oniceconnectionstatechange = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.close();
      pcRef.current = null;
    }
    localSenderRef.current = null;
    pendingCandidatesRef.current = [];
    makingOfferRef.current = false;
    ignoreOfferRef.current = false;
    if (audioRef.current) {
      audioRef.current.srcObject = null;
    }
  }, []);

  const stopLocalMicStream = useCallback(() => {
    stopLocalMeter.current?.();
    stopLocalMeter.current = null;
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => track.stop());
      localStreamRef.current = null;
    }
  }, []);

  const updateConnectionBadge = useCallback(() => {
    const pc = pcRef.current;
    const pOnline = Boolean(partnerRef.current?.isOnline);
    const anyVoiceActive = micOnRef.current || partnerVoiceRef.current.micOn;

    if (!anyVoiceActive) {
      setConnectionState('idle');
      return;
    }
    if (!pOnline) {
      setConnectionState('waiting_partner');
      return;
    }
    if (!pc) {
      setConnectionState('connecting');
      return;
    }
    const state = pc.iceConnectionState;
    if (state === 'connected' || state === 'completed') {
      setConnectionState('connected');
    } else if (state === 'disconnected' || state === 'failed') {
      setConnectionState('reconnecting');
    } else {
      setConnectionState('connecting');
    }
  }, []);

  const ensurePeerConnection = useCallback(async () => {
    if (pcRef.current) return pcRef.current;

    try {
      const { iceServers } = await api.getIceServers();
      if (Array.isArray(iceServers) && iceServers.length > 0) {
        iceServersRef.current = iceServers;
      }
    } catch {
      // Fallback to default STUN server
    }

    const pc = new RTCPeerConnection({ iceServers: iceServersRef.current });
    pcRef.current = pc;

    pc.onicecandidate = ({ candidate }) => {
      const currentPartner = partnerRef.current;
      if (candidate && socket?.connected && currentPartner) {
        socket.emit('voice:signal', {
          toUserId: currentPartner.id,
          candidate: candidate.toJSON(),
        });
      }
    };

    pc.ontrack = (event) => {
      const [remoteStream] = event.streams;
      if (audioRef.current && remoteStream) {
        audioRef.current.srcObject = remoteStream;
        audioRef.current.volume = speakerVolume;
        void audioRef.current.play().catch(() => undefined);
      }
    };

    pc.onnegotiationneeded = async () => {
      const currentPartner = partnerRef.current;
      if (!socket?.connected || !currentPartner?.isOnline) return;
      try {
        makingOfferRef.current = true;
        await pc.setLocalDescription();
        if (pc.localDescription) {
          socket.emit('voice:signal', {
            toUserId: currentPartner.id,
            description: pc.localDescription.toJSON(),
          });
        }
      } catch {
        // Handled cleanly by perfect negotiation
      } finally {
        makingOfferRef.current = false;
      }
    };

    pc.oniceconnectionstatechange = () => {
      updateConnectionBadge();
      if (pc.iceConnectionState === 'failed') {
        pc.restartIce();
      } else if (pc.iceConnectionState === 'disconnected') {
        if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = window.setTimeout(() => {
          if (pcRef.current === pc && (pc.iceConnectionState === 'disconnected' || pc.iceConnectionState === 'failed')) {
            pc.restartIce();
          }
        }, 2500);
      }
    };

    pc.onconnectionstatechange = () => {
      updateConnectionBadge();
    };

    return pc;
  }, [socket, speakerVolume, updateConnectionBadge]);

  const attachTrackAndNegotiate = useCallback(async () => {
    const stream = localStreamRef.current;
    const currentPartner = partnerRef.current;
    if (!stream || !currentPartner?.isOnline || !socket?.connected) {
      updateConnectionBadge();
      return;
    }

    const pc = await ensurePeerConnection();
    const audioTrack = stream.getAudioTracks()[0];
    if (audioTrack && !localSenderRef.current) {
      localSenderRef.current = pc.addTrack(audioTrack, stream);
    }
    updateConnectionBadge();
  }, [ensurePeerConnection, socket, updateConnectionBadge]);

  const turnMicOn = useCallback(async () => {
    if (micOnRef.current) return;
    setError(null);
    setConnectionState('requesting_mic');

    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setError(formatMicError(new Error('Insecure context')));
      setConnectionState('error');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });

      localStreamRef.current = stream;
      micOnRef.current = true;
      setMicOn(true);
      setMuted(false);
      startLocalMeter(stream);

      socket?.emit('voice:state', { micOn: true, muted: false });
      await attachTrackAndNegotiate();
    } catch (err) {
      stopLocalMicStream();
      micOnRef.current = false;
      setMicOn(false);
      setError(formatMicError(err));
      setConnectionState('error');
    }
  }, [attachTrackAndNegotiate, socket, startLocalMeter, stopLocalMicStream]);

  const turnMicOff = useCallback(() => {
    micOnRef.current = false;
    setMicOn(false);
    setMuted(false);
    setError(null);

    if (pcRef.current && localSenderRef.current) {
      try {
        pcRef.current.removeTrack(localSenderRef.current);
      } catch {
        // Ignore if already closed
      }
      localSenderRef.current = null;
    }

    stopLocalMicStream();
    socket?.emit('voice:state', { micOn: false, muted: false });

    if (!partnerVoiceRef.current.micOn) {
      closePeerConnection();
    }
    updateConnectionBadge();
  }, [closePeerConnection, socket, stopLocalMicStream, updateConnectionBadge]);

  const toggleMute = useCallback(() => {
    if (!micOnRef.current || !localStreamRef.current) return;
    const nextMuted = !muted;
    localStreamRef.current.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted;
    });
    setMuted(nextMuted);
    socket?.emit('voice:state', { micOn: true, muted: nextMuted });
  }, [muted, socket]);

  const reconnectVoice = useCallback(async () => {
    if (!micOnRef.current && !partnerVoiceRef.current.micOn) return;
    setConnectionState('reconnecting');
    closePeerConnection();
    if (micOnRef.current) {
      await attachTrackAndNegotiate();
    } else if (partnerRef.current?.isOnline) {
      socket?.emit('voice:request_state');
    }
  }, [attachTrackAndNegotiate, closePeerConnection, socket]);

  const setSpeakerVolume = useCallback((vol: number) => {
    const clamped = Math.max(0, Math.min(1, vol));
    setSpeakerVolumeState(clamped);
    if (audioRef.current) {
      audioRef.current.volume = clamped;
    }
  }, []);

  // Listen to room voice state & WebRTC signals
  useEffect(() => {
    if (!socket) return;

    const handleRoomState = (payload: { roomId: string; states: Record<string, VoicePeerState> }) => {
      if (payload.roomId !== roomId) return;
      const pId = partnerRef.current?.id;
      const nextPartnerState = pId && payload.states[pId] ? payload.states[pId] : { micOn: false, muted: false };
      partnerVoiceRef.current = nextPartnerState;
      setPartnerVoice(nextPartnerState);

      if (!micOnRef.current && !nextPartnerState.micOn) {
        closePeerConnection();
      }
      updateConnectionBadge();
    };

    const handleSignal = async (payload: {
      fromUserId: string;
      description?: RTCSessionDescriptionInit | null;
      candidate?: RTCIceCandidateInit | null;
    }) => {
      const currentPartner = partnerRef.current;
      if (!currentPartner || payload.fromUserId !== currentPartner.id) return;

      try {
        const pc = await ensurePeerConnection();

        if (payload.description) {
          const desc = payload.description;
          const offerCollision =
            desc.type === 'offer' && (makingOfferRef.current || pc.signalingState !== 'stable');

          ignoreOfferRef.current = !isPolite && offerCollision;
          if (ignoreOfferRef.current) return;

          if (offerCollision) {
            await Promise.all([
              pc.setLocalDescription({ type: 'rollback' }),
              pc.setRemoteDescription(desc),
            ]);
          } else {
            await pc.setRemoteDescription(desc);
          }

          while (pendingCandidatesRef.current.length > 0) {
            const c = pendingCandidatesRef.current.shift();
            if (c) await pc.addIceCandidate(c).catch(() => undefined);
          }

          if (desc.type === 'offer') {
            await pc.setLocalDescription();
            if (pc.localDescription) {
              socket.emit('voice:signal', {
                toUserId: currentPartner.id,
                description: pc.localDescription.toJSON(),
              });
            }
          }
        } else if (payload.candidate) {
          if (pc.remoteDescription) {
            await pc.addIceCandidate(payload.candidate).catch(() => undefined);
          } else {
            pendingCandidatesRef.current.push(payload.candidate);
          }
        }
      } catch {
        if (!ignoreOfferRef.current) {
          setConnectionState('reconnecting');
        }
      }
    };

    socket.on('voice:room_state', handleRoomState);
    socket.on('voice:signal', handleSignal);
    socket.emit('voice:request_state');

    return () => {
      socket.off('voice:room_state', handleRoomState);
      socket.off('voice:signal', handleSignal);
    };
  }, [socket, roomId, isPolite, closePeerConnection, ensurePeerConnection, updateConnectionBadge]);

  // If partner comes online while our mic is already ON, negotiate automatically
  useEffect(() => {
    if (partner?.isOnline && micOnRef.current) {
      void attachTrackAndNegotiate();
    } else if (!partner?.isOnline) {
      closePeerConnection();
      updateConnectionBadge();
    }
  }, [partner?.isOnline, partner?.id, attachTrackAndNegotiate, closePeerConnection, updateConnectionBadge]);

  // Clean shutdown when unmounting / leaving room
  useEffect(() => {
    return () => {
      micOnRef.current = false;
      stopLocalMicStream();
      closePeerConnection();
    };
  }, [closePeerConnection, stopLocalMicStream]);

  return {
    audioRef,
    micOn,
    muted,
    connectionState,
    error,
    partnerVoice,
    localSpeaking: micOn && !muted && localSpeaking,
    speakerVolume,
    turnMicOn,
    turnMicOff,
    toggleMute,
    reconnectVoice,
    setSpeakerVolume,
  };
}
