import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import {
  AlertTriangle,
  BookmarkCheck,
  Clock,
  Film,
  FolderOpen,
  Globe,
  Maximize2,
  MessageCircleHeart,
  Mic,
  MicOff,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Send,
  ShieldCheck,
  Sparkles,
  Timer,
  Tv,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { api } from '../api';
import { ChatPanel } from './ChatPanel';
import { isCapacitorNative } from '../utils/serverConfig';
import { TogetherLibVlc } from '../utils/togetherLibVlc';
import type { RemoteStreamOffer } from '../hooks/useMovieStream';
import type { ChatMessage, MoviePlaybackState, MovieSourceType, RoomMember, User } from '../types';

const SAMPLE_CC_URL = 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4';
const FS_QUICK_EMOJIS = ['❤️', '😂', '🥰', '🍿', '🔥', '🌙'];

interface WatchRoomPanelProps {
  user: User;
  roomId: string;
  partner?: RoomMember;
  socket: Socket | null;
  initialTitle?: string;
  // Chat + Mic props so both stay accessible right inside Watch Room & Fullscreen
  messages: ChatMessage[];
  chatLoading: boolean;
  partnerTyping: boolean;
  unreadCount: number;
  micOn: boolean;
  muted: boolean;
  partnerSpeaking: boolean;
  onTurnMicOn: () => void;
  onTurnMicOff: () => void;
  onToggleMute: () => void;
  hostStream: { streamId: string; title: string; fileSize: number } | null;
  remoteStream: RemoteStreamOffer | null;
  streamStatus: 'idle' | 'p2p' | 'relay';
  onStartHostStream: (meta: { title: string; fileSize: number; mimeType: string }) => Promise<string | null>;
  onStopHostStream: () => void;
  onStopRemoteStream: () => Promise<void>;
  onSendMessage: (body: string, kind: 'text' | 'goodnight') => Promise<void>;
  onTypingChange: (isTyping: boolean) => void;
  onMarkChatRead: () => void;
  onOpenPhoneVideo?: () => void;
  onSavedToHistory: () => void;
}

function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function WatchRoomPanel({
  user,
  roomId,
  partner,
  socket,
  initialTitle = '',
  messages,
  chatLoading,
  partnerTyping,
  unreadCount,
  micOn,
  muted,
  partnerSpeaking,
  onTurnMicOn,
  onTurnMicOff,
  onToggleMute,
  hostStream,
  remoteStream,
  streamStatus,
  onStartHostStream,
  onStopHostStream,
  onStopRemoteStream,
  onSendMessage,
  onTypingChange,
  onMarkChatRead,
  onOpenPhoneVideo,
  onSavedToHistory,
}: WatchRoomPanelProps) {
  const [playback, setPlayback] = useState<MoviePlaybackState>({
    roomId,
    title: '',
    sourceType: 'url',
    mediaUrl: '',
    status: 'idle',
    positionSec: 0,
    durationSec: 0,
    playbackRate: 1,
    updatedBy: null,
    updatedAt: null,
  });

  const isNativeAndroid = isCapacitorNative();
  const [sourceMode, setSourceMode] = useState<MovieSourceType>(isNativeAndroid ? 'local' : 'url');
  const [nativeTitle, setNativeTitle] = useState<string | null>(null);
  const effectiveNativeTitle = nativeTitle || remoteStream?.title || null;
  const lastAutoLaunchUrlRef = useRef<string>('');
  const [movieTitleInput, setMovieTitleInput] = useState(initialTitle);
  const [movieUrlInput, setMovieUrlInput] = useState('');
  const [watchPartyMins, setWatchPartyMins] = useState('120');
  const [localObjectUrl, setLocalObjectUrl] = useState<string | null>(null);
  const [localFileName, setLocalFileName] = useState<string>('');
  const [localPos, setLocalPos] = useState(0);
  const [localDuration, setLocalDuration] = useState(0);
  const [videoVolume, setVideoVolume] = useState(0.9);
  const [videoMuted, setVideoMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showSideChat, setShowSideChat] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [partnerProgress, setPartnerProgress] = useState<{
    positionSec: number;
    status: 'playing' | 'paused';
    timestamp: number;
  } | null>(null);
  const [countdownLeft, setCountdownLeft] = useState<number | null>(null);
  const [savingHistory, setSavingHistory] = useState(false);
  const [videoLoading, setVideoLoading] = useState(false);
  const [fsControlsVisible, setFsControlsVisible] = useState(true);
  const [fsChatOpen, setFsChatOpen] = useState(false);
  const [fsDraft, setFsDraft] = useState('');
  const [fsToastMsg, setFsToastMsg] = useState<{ sender: string; body: string } | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const fsChatEndRef = useRef<HTMLDivElement | null>(null);
  const lastSeenFsMsgIdRef = useRef<string | null>(null);
  const fsHideTimerRef = useRef<number | null>(null);
  const suppressLocalUntilRef = useRef(0);
  const seqRef = useRef(0);
  const lastTimeTickUiRef = useRef(0);
  const nativeTitleRef = useRef<string | null>(null);
  nativeTitleRef.current = effectiveNativeTitle;
  const isRemoteReceiverRef = useRef(false);
  isRemoteReceiverRef.current = Boolean(remoteStream && !nativeTitle);
  const lastNativePosRef = useRef(0);
  const lastNativeStateRef = useRef<'playing' | 'paused' | 'stopped'>('paused');
  const overlayCallbacksRef = useRef({
    micOn,
    onTurnMicOn,
    onTurnMicOff,
    onToggleMute,
    onSendMessage,
    onMarkChatRead,
  });
  overlayCallbacksRef.current = {
    micOn,
    onTurnMicOn,
    onTurnMicOff,
    onToggleMute,
    onSendMessage,
    onMarkChatRead,
  };
  const playbackRef = useRef(playback);
  playbackRef.current = playback;

  useEffect(() => {
    if (initialTitle) {
      setMovieTitleInput(initialTitle);
    }
  }, [initialTitle]);

  // Revoke local blob URL on unmount or change
  useEffect(() => {
    return () => {
      if (localObjectUrl) {
        URL.revokeObjectURL(localObjectUrl);
      }
    };
  }, [localObjectUrl]);

  // Fetch initial movie room state
  useEffect(() => {
    let active = true;
    api
      .getMovieState()
      .then(({ playback: initial }) => {
        if (!active) return;
        setPlayback(initial);
        if (initial.title) setMovieTitleInput(initial.title);
        if ((initial.title || initial.mediaUrl) && (initial.sourceType === 'url' || initial.sourceType === 'local' || initial.sourceType === 'watchparty')) {
          setSourceMode(initial.sourceType);
        }
        if (initial.mediaUrl) setMovieUrlInput(initial.mediaUrl);
        setLocalPos(initial.positionSec || 0);
        setLocalDuration(initial.durationSec || 0);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [roomId]);

  useEffect(() => {
    const onFsChange = () => {
      const active = Boolean(document.fullscreenElement);
      setIsFullscreen(active);
      const orient = screen.orientation as { unlock?: () => void } | undefined;
      if (!active) {
        try {
          orient?.unlock?.();
        } catch {
          // ignore orientation unlock failure
        }
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Auto-hide fullscreen controls after 4.5s unless chat pop-up is open
  const bumpFsControls = useCallback(() => {
    setFsControlsVisible(true);
    if (fsHideTimerRef.current) window.clearTimeout(fsHideTimerRef.current);
    if (isFullscreen && !fsChatOpen) {
      fsHideTimerRef.current = window.setTimeout(() => {
        setFsControlsVisible(false);
      }, 4500);
    }
  }, [isFullscreen, fsChatOpen]);

  useEffect(() => {
    if (!isFullscreen) {
      setFsChatOpen(false);
      setFsControlsVisible(true);
      setFsToastMsg(null);
      if (fsHideTimerRef.current) window.clearTimeout(fsHideTimerRef.current);
      return;
    }
    bumpFsControls();
  }, [isFullscreen, fsChatOpen, bumpFsControls]);

  // Show incoming partner messages as a mini pop-up toast in fullscreen when chat drawer is closed
  useEffect(() => {
    const latest = messages[messages.length - 1];
    if (!latest) return;
    if (lastSeenFsMsgIdRef.current === null) {
      lastSeenFsMsgIdRef.current = latest.id;
      return;
    }
    if (latest.id === lastSeenFsMsgIdRef.current) return;
    lastSeenFsMsgIdRef.current = latest.id;

    if (fsChatOpen) {
      fsChatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      onMarkChatRead();
      return;
    }
    if (isFullscreen && latest.senderId !== user.id) {
      setFsToastMsg({
        sender: partner?.name || 'Partner',
        body: latest.body,
      });
      const tid = window.setTimeout(() => setFsToastMsg(null), 4200);
      return () => window.clearTimeout(tid);
    }
  }, [messages, isFullscreen, fsChatOpen, user.id, partner?.name, onMarkChatRead]);

  useEffect(() => {
    if (fsChatOpen) {
      fsChatEndRef.current?.scrollIntoView({ behavior: 'auto' });
      onMarkChatRead();
    }
  }, [fsChatOpen, onMarkChatRead]);

  // Apply incoming synchronized playback state to HTML5 <video> or Android Native TextureView safely
  const applyRemoteToVideo = useCallback(
    (next: MoviePlaybackState, serverTimestamp?: number) => {
      let targetPos = next.positionSec || 0;
      if (next.status === 'playing' && serverTimestamp) {
        const latencySec = Math.max(0, Math.min(2.5, (Date.now() - serverTimestamp) / 1000));
        targetPos += latencySec;
      }

      setLocalPos(targetPos);
      if (next.durationSec > 0) setLocalDuration(next.durationSec);

      if (isNativeAndroid && nativeTitleRef.current && next.sourceType !== 'watchparty') {
        suppressLocalUntilRef.current = Date.now() + 900;
        if (Math.abs(lastNativePosRef.current - targetPos) > 1.3) {
          void TogetherLibVlc.seekTo({ positionSec: targetPos });
          lastNativePosRef.current = targetPos;
        }
        if (next.status === 'playing' && lastNativeStateRef.current !== 'playing') {
          void TogetherLibVlc.play();
        } else if (next.status !== 'playing' && lastNativeStateRef.current === 'playing') {
          void TogetherLibVlc.pause();
        }
        return;
      }

      const video = videoRef.current;
      if (!video || next.sourceType === 'watchparty') return;

      suppressLocalUntilRef.current = Date.now() + 800;

      if (Math.abs(video.currentTime - targetPos) > 0.9) {
        try {
          video.currentTime = targetPos;
        } catch {
          // Video metadata may not be loaded yet
        }
      }

      if (next.status === 'playing' && video.paused) {
        void video.play().catch(() => {
          setSyncNotice('Browser paused autoplay—click Play once to sync audio/video.');
        });
      } else if (next.status !== 'playing' && !video.paused) {
        video.pause();
      }
    },
    [isNativeAndroid]
  );

  // Android Native LibVLC TextureView event listeners + live Chat/Mic fullscreen sync
  useEffect(() => {
    if (!isNativeAndroid) return;
    let stateHandle: { remove: () => Promise<void> } | null = null;
    let uiHandle: { remove: () => Promise<void> } | null = null;

    void TogetherLibVlc.addListener('vlcState', (data) => {
      setLocalPos(data.positionSec);
      if (data.durationSec > 0) setLocalDuration(data.durationSec);
      if (data.state === 'playing' || data.state === 'paused') {
        const nextStatus: 'playing' | 'paused' = data.state;
        setPlayback((prev) => ({ ...prev, status: nextStatus, positionSec: data.positionSec }));
      }
      if (!nativeTitleRef.current || !socket?.connected) return;
      if (Date.now() < suppressLocalUntilRef.current) {
        lastNativePosRef.current = data.positionSec;
        lastNativeStateRef.current = data.state;
        return;
      }

      const prevState = lastNativeStateRef.current;
      const prevPos = lastNativePosRef.current;
      let action: 'play' | 'pause' | 'seek' | null = null;
      if (data.state !== prevState && (data.state === 'playing' || data.state === 'paused')) {
        if (!isRemoteReceiverRef.current) {
          action = data.state === 'playing' ? 'play' : 'pause';
        }
      } else if (Math.abs(data.positionSec - prevPos) > 2.5) {
        action = 'seek';
      }

      lastNativePosRef.current = data.positionSec;
      lastNativeStateRef.current = data.state;

      if (action) {
        seqRef.current += 1;
        socket.emit('movie:control', {
          action,
          positionSec: data.positionSec,
          durationSec: data.durationSec || 0,
          seq: seqRef.current,
          clientSentAt: Date.now(),
        });
      }
    }).then((h) => {
      stateHandle = h;
    });

    void TogetherLibVlc.addListener('vlcUiAction', (data) => {
      const cb = overlayCallbacksRef.current;
      if (data.action === 'toggleMic') {
        if (!cb.micOn) cb.onTurnMicOn();
        else cb.onToggleMute();
      } else if (data.action === 'turnMicOff') {
        cb.onTurnMicOff();
      } else if (data.action === 'markChatRead') {
        cb.onMarkChatRead();
      } else if (data.action === 'sendChat' && data.body) {
        void cb.onSendMessage(data.body, 'text');
      } else if (data.action === 'videoError' && data.body) {
        setVideoError(data.body);
      }
    }).then((h) => {
      uiHandle = h;
    });

    return () => {
      void stateHandle?.remove();
      void uiHandle?.remove();
    };
  }, [isNativeAndroid, socket]);

  useEffect(() => {
    if (!isNativeAndroid || !effectiveNativeTitle) return;
    const recent = messages.slice(-20).map((m) => ({
      id: m.id,
      sender: m.senderId === user.id ? 'You' : partner?.name || 'Partner',
      body: m.body,
      isSelf: m.senderId === user.id,
    }));
    void TogetherLibVlc.syncOverlayState({
      micOn,
      muted,
      partnerSpeaking,
      unreadCount,
      messages: recent,
    }).catch(() => undefined);
  }, [isNativeAndroid, effectiveNativeTitle, messages, unreadCount, micOn, muted, partnerSpeaking, user.id, partner?.name]);

  useEffect(() => {
    if (remoteStream?.streamId) {
      suppressLocalUntilRef.current = Date.now() + 4000;
      setMovieTitleInput(remoteStream.title);
      setLocalFileName(remoteStream.title);
    }
  }, [remoteStream?.streamId, remoteStream?.title]);

  // Socket listeners for Movie Room
  useEffect(() => {
    if (!socket) return;

    const handleMovieState = (payload: {
      playback: MoviePlaybackState;
      originUserId: string;
      serverTimestamp: number;
    }) => {
      setPlayback(payload.playback);
      setVideoError(null);
      if (payload.playback.title) setMovieTitleInput(payload.playback.title);
      if (payload.playback.sourceType === 'url' && payload.playback.mediaUrl) {
        setSourceMode('url');
        setMovieUrlInput(payload.playback.mediaUrl);
        if (
          isNativeAndroid &&
          payload.originUserId !== user.id &&
          lastAutoLaunchUrlRef.current !== payload.playback.mediaUrl
        ) {
          lastAutoLaunchUrlRef.current = payload.playback.mediaUrl;
          setNativeTitle(payload.playback.title || 'Shared Movie');
          void TogetherLibVlc.loadUrlMedia({
            url: payload.playback.mediaUrl,
            autoFullscreen: true,
          }).catch(() => undefined);
        }
      } else if (payload.playback.sourceType === 'local') {
        setSourceMode('local');
      } else if (payload.playback.sourceType === 'watchparty') {
        setSourceMode('watchparty');
      }
      applyRemoteToVideo(payload.playback, payload.serverTimestamp);
    };

    const handleMovieControl = (payload: {
      playback: MoviePlaybackState;
      action: string;
      originUserId: string;
      serverTimestamp: number;
    }) => {
      setPlayback(payload.playback);
      if (payload.originUserId !== user.id || payload.action === 'resync') {
        applyRemoteToVideo(payload.playback, payload.serverTimestamp);
      }
    };

    const handlePartnerProgress = (payload: {
      userId: string;
      positionSec: number;
      durationSec: number;
      status: 'playing' | 'paused';
      timestamp: number;
    }) => {
      if (payload.userId !== user.id) {
        setPartnerProgress({
          positionSec: payload.positionSec,
          status: payload.status,
          timestamp: payload.timestamp,
        });
      }
    };

    const handleCountdown = (payload: { startAtMs: number; seconds: number }) => {
      const tick = () => {
        const remaining = Math.ceil((payload.startAtMs - Date.now()) / 1000);
        if (remaining <= 0) {
          setCountdownLeft(null);
          // Start playback cleanly when countdown finishes
          if (videoRef.current && playbackRef.current.sourceType !== 'watchparty') {
            suppressLocalUntilRef.current = Date.now() + 800;
            void videoRef.current.play().catch(() => undefined);
          }
          setPlayback((prev) => ({ ...prev, status: 'playing' }));
          return false;
        }
        setCountdownLeft(remaining);
        return true;
      };
      if (tick()) {
        const interval = window.setInterval(() => {
          if (!tick()) {
            window.clearInterval(interval);
          }
        }, 200);
      }
    };

    socket.on('movie:state', handleMovieState);
    socket.on('movie:control', handleMovieControl);
    socket.on('movie:partner_progress', handlePartnerProgress);
    socket.on('movie:countdown', handleCountdown);

    return () => {
      socket.off('movie:state', handleMovieState);
      socket.off('movie:control', handleMovieControl);
      socket.off('movie:partner_progress', handlePartnerProgress);
      socket.off('movie:countdown', handleCountdown);
    };
  }, [socket, user.id, applyRemoteToVideo]);

  // Keep mobile screen awake while watching a movie
  useEffect(() => {
    if (playback.status !== 'playing') return;
    let wakeSentinel: { release: () => Promise<void> } | null = null;
    let canceled = false;

    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    nav.wakeLock
      ?.request('screen')
      .then((sentinel) => {
        if (canceled) {
          void sentinel.release().catch(() => undefined);
        } else {
          wakeSentinel = sentinel;
        }
      })
      .catch(() => undefined);

    return () => {
      canceled = true;
      void wakeSentinel?.release().catch(() => undefined);
    };
  }, [playback.status]);

  // Watch-party software clock progression when sourceType === 'watchparty' and playing
  useEffect(() => {
    if (playback.sourceType !== 'watchparty' || playback.status !== 'playing') return;
    const id = window.setInterval(() => {
      setLocalPos((prev) => {
        const dur = playback.durationSec || Number(watchPartyMins) * 60 || 7200;
        return Math.min(dur, prev + 1);
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [playback.sourceType, playback.status, playback.durationSec, watchPartyMins]);

  // Heartbeat every 3s while playing so partner sees live sync & drift
  useEffect(() => {
    if (!socket?.connected || playback.status !== 'playing') return;
    const id = window.setInterval(() => {
      const pos =
        playback.sourceType === 'watchparty'
          ? localPos
          : videoRef.current?.currentTime ?? localPos;
      const dur =
        playback.sourceType === 'watchparty'
          ? playback.durationSec
          : videoRef.current?.duration || localDuration;
      socket.emit('movie:heartbeat', {
        positionSec: pos,
        durationSec: dur,
        status: 'playing',
      });
    }, 3000);
    return () => window.clearInterval(id);
  }, [socket, playback.status, playback.sourceType, playback.durationSec, localPos, localDuration]);

  const emitControl = useCallback(
    (action: 'play' | 'pause' | 'seek' | 'resync', positionSec: number) => {
      if (!socket?.connected) return;
      seqRef.current += 1;
      const dur =
        playbackRef.current.sourceType === 'watchparty'
          ? playbackRef.current.durationSec
          : videoRef.current?.duration || localDuration;
      socket.emit('movie:control', {
        action,
        positionSec,
        durationSec: Number.isFinite(dur) ? dur : 0,
        seq: seqRef.current,
        clientSentAt: Date.now(),
      });
    },
    [socket, localDuration]
  );

  function handleLoadMovieUrl(e: React.FormEvent) {
    e.preventDefault();
    if (!socket?.connected) return;
    const url = movieUrlInput.trim();
    const title = movieTitleInput.trim() || 'Shared Movie';
    setVideoError(null);
    setSyncNotice(null);
    socket.emit(
      'movie:load',
      {
        title,
        sourceType: 'url',
        mediaUrl: url,
        durationSec: 0,
      },
      (ack?: { ok: boolean; error?: string }) => {
        if (!ack?.ok) {
          setVideoError(ack?.error || 'Could not load video URL.');
        }
      }
    );
    if (isNativeAndroid && url) {
      onStopHostStream();
      setNativeTitle(title);
      lastAutoLaunchUrlRef.current = url;
      void TogetherLibVlc.loadUrlMedia({ url, autoFullscreen: true }).catch((err) => {
        setVideoError(err instanceof Error ? err.message : 'Could not open video URL.');
      });
    }
  }

  async function handlePickNativeAndroidMovie() {
    setVideoError(null);
    setSyncNotice(null);
    try {
      await onStopRemoteStream();
      const res = await TogetherLibVlc.pickAndLoadMedia();
      setNativeTitle(res.title);
      setLocalFileName(res.title);
      setMovieTitleInput(res.title);
      setLocalPos(0);
      socket?.emit('movie:load', {
        title: res.title,
        sourceType: 'local',
        mediaUrl: '',
        durationSec: 0,
      });
      socket?.emit('movie:control', {
        action: 'play',
        positionSec: 0,
        durationSec: 0,
        seq: ++seqRef.current,
        clientSentAt: Date.now(),
      });
      if (res.fileSize > 0) {
        await onStartHostStream({
          title: res.title,
          fileSize: res.fileSize,
          mimeType: res.mimeType || 'video/mp4',
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg && !msg.includes('No video selected')) {
        setVideoError(msg);
      }
    }
  }

  async function handleCloseNativePlayer() {
    onStopHostStream();
    await onStopRemoteStream();
    await TogetherLibVlc.closePlayer().catch(() => undefined);
    setNativeTitle(null);
  }

  function handlePickLocalFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (localObjectUrl) {
      URL.revokeObjectURL(localObjectUrl);
    }
    const blobUrl = URL.createObjectURL(file);
    setLocalObjectUrl(blobUrl);
    setLocalFileName(file.name);
    setVideoError(null);

    const cleanTitle = movieTitleInput.trim() || file.name.replace(/\.[^.]+$/, '');
    setMovieTitleInput(cleanTitle);

    socket?.emit('movie:load', {
      title: cleanTitle,
      sourceType: 'local',
      mediaUrl: '',
      durationSec: 0,
    });
  }

  function handleStartWatchParty(e: React.FormEvent) {
    e.preventDefault();
    const mins = Math.max(1, Number(watchPartyMins) || 90);
    setVideoError(null);
    socket?.emit('movie:load', {
      title: movieTitleInput.trim() || 'Streaming Watch-Party',
      sourceType: 'watchparty',
      mediaUrl: '',
      durationSec: mins * 60,
    });
  }

  function handlePlayPauseToggle() {
    const isPlaying = playback.status === 'playing';
    if (isNativeAndroid && effectiveNativeTitle) {
      suppressLocalUntilRef.current = Date.now() + 900;
      if (isPlaying) void TogetherLibVlc.pause();
      else void TogetherLibVlc.play();
      emitControl(isPlaying ? 'pause' : 'play', localPos);
      return;
    }

    const video = videoRef.current;
    const currentPos =
      playback.sourceType === 'watchparty' ? localPos : video?.currentTime ?? localPos;

    if (playback.sourceType !== 'watchparty' && video) {
      suppressLocalUntilRef.current = Date.now() + 800;
      if (isPlaying) {
        video.pause();
      } else {
        void video.play().catch(() => undefined);
      }
    }
    emitControl(isPlaying ? 'pause' : 'play', currentPos);
  }

  function handleSeekBy(deltaSec: number) {
    const dur =
      playback.sourceType === 'watchparty'
        ? playback.durationSec || Number(watchPartyMins) * 60
        : isNativeAndroid && effectiveNativeTitle
          ? localDuration
          : videoRef.current?.duration || localDuration || 0;
    const base =
      playback.sourceType === 'watchparty' || (isNativeAndroid && effectiveNativeTitle)
        ? localPos
        : videoRef.current?.currentTime ?? localPos;
    const target = Math.max(0, dur > 0 ? Math.min(dur, base + deltaSec) : base + deltaSec);
    if (isNativeAndroid && effectiveNativeTitle && playback.sourceType !== 'watchparty') {
      suppressLocalUntilRef.current = Date.now() + 900;
      void TogetherLibVlc.seekTo({ positionSec: target });
    } else if (playback.sourceType !== 'watchparty' && videoRef.current) {
      suppressLocalUntilRef.current = Date.now() + 800;
      videoRef.current.currentTime = target;
    }
    setLocalPos(target);
    emitControl('seek', target);
  }

  function handleScrub(targetSec: number) {
    if (isNativeAndroid && effectiveNativeTitle && playback.sourceType !== 'watchparty') {
      suppressLocalUntilRef.current = Date.now() + 900;
      void TogetherLibVlc.seekTo({ positionSec: targetSec });
    } else if (playback.sourceType !== 'watchparty' && videoRef.current) {
      suppressLocalUntilRef.current = Date.now() + 800;
      videoRef.current.currentTime = targetSec;
    }
    setLocalPos(targetSec);
    emitControl('seek', targetSec);
  }

  function handleManualResync() {
    const currentPos =
      playback.sourceType === 'watchparty' || (isNativeAndroid && effectiveNativeTitle)
        ? localPos
        : videoRef.current?.currentTime ?? localPos;
    emitControl('resync', currentPos);
    setSyncNotice('Resynchronized both screens.');
    window.setTimeout(() => setSyncNotice(null), 2500);
  }

  async function toggleFullscreen() {
    if (isNativeAndroid && effectiveNativeTitle && playback.sourceType !== 'watchparty') {
      await TogetherLibVlc.toggleFullscreen();
      return;
    }
    const orient = screen.orientation as { lock?: (o: string) => Promise<void>; unlock?: () => void } | undefined;
    if (isFullscreen) {
      if (document.fullscreenElement) {
        await document.exitFullscreen().catch(() => undefined);
      }
      setIsFullscreen(false);
      try {
        orient?.unlock?.();
      } catch {
        // ignore
      }
      return;
    }

    setIsFullscreen(true);
    if (stageRef.current?.requestFullscreen) {
      await stageRef.current.requestFullscreen().catch(() => undefined);
    }
    try {
      await orient?.lock?.('landscape');
    } catch {
      // Orientation lock optional on desktop / unsupported WebViews
    }
  }

  async function handleSaveToHistory() {
    if (!playback.title && !movieTitleInput.trim()) return;
    setSavingHistory(true);
    try {
      await api.addMovieHistory({
        title: playback.title || movieTitleInput.trim(),
        sourceType: playback.sourceType,
        durationSec: localDuration || playback.durationSec || 0,
        rating: 5,
        note: 'Watched together in Movie Room',
      });
      onSavedToHistory();
      setSyncNotice('Saved to Shared Movie History!');
      window.setTimeout(() => setSyncNotice(null), 2500);
    } finally {
      setSavingHistory(false);
    }
  }

  const activeVideoSrc =
    playback.sourceType === 'local'
      ? localObjectUrl || undefined
      : playback.sourceType === 'url'
        ? playback.mediaUrl || undefined
        : undefined;

  const driftSec = useMemo(() => {
    if (!partnerProgress) return null;
    if (Date.now() - partnerProgress.timestamp > 8000) return null;
    return Math.abs(localPos - partnerProgress.positionSec);
  }, [partnerProgress, localPos]);

  const effectiveDuration =
    playback.sourceType === 'watchparty'
      ? playback.durationSec || Number(watchPartyMins) * 60
      : localDuration || playback.durationSec || 0;

  return (
    <div className="space-y-4 min-w-0 w-full max-w-full">
      {/* Source Selector Card */}
      <section className="glass-panel rounded-3xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5 p-1 rounded-2xl bg-black/40 border border-white/10">
            {(isNativeAndroid
              ? [
                  { id: 'local' as const, label: 'Phone Movie / Series', icon: FolderOpen },
                  { id: 'url' as const, label: 'Video Link', icon: Globe },
                  { id: 'watchparty' as const, label: 'App Timer', icon: Tv },
                ]
              : [
                  { id: 'url' as const, label: 'Video URL', icon: Globe },
                  { id: 'local' as const, label: 'Your Video File', icon: FolderOpen },
                  { id: 'watchparty' as const, label: 'Streaming Watch-Party', icon: Tv },
                ]
            ).map((tab) => {
              const Icon = tab.icon;
              const active = sourceMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSourceMode(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium transition cursor-pointer ${
                    active
                      ? 'bg-gradient-to-r from-pink-500/80 to-purple-600/80 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            {(playback.title || movieTitleInput.trim()) && (
              <button
                type="button"
                disabled={savingHistory}
                onClick={handleSaveToHistory}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-pink-200 transition cursor-pointer disabled:opacity-50"
              >
                <BookmarkCheck className="h-3.5 w-3.5" />
                {savingHistory ? 'Saving...' : 'Log to History'}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const next = !showSideChat;
                setShowSideChat(next);
                if (next) onMarkChatRead();
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-medium transition cursor-pointer ${
                showSideChat
                  ? 'bg-pink-500/20 border-pink-400/40 text-pink-100'
                  : 'bg-white/5 hover:bg-white/10 border-white/10 text-slate-200'
              }`}
            >
              <MessageCircleHeart className="h-3.5 w-3.5 text-pink-300" />
              Chat {unreadCount > 0 ? `(${unreadCount})` : ''}
            </button>
          </div>
        </div>

        {sourceMode === 'url' && (
          <form onSubmit={handleLoadMovieUrl} className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
            <input
              type="text"
              value={movieTitleInput}
              onChange={(e) => setMovieTitleInput(e.target.value)}
              placeholder="Movie title"
              className="md:col-span-3 rounded-xl bg-white/5 border border-white/10 px-3.5 py-2.5 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-pink-400/70"
            />
            <input
              type="url"
              required
              value={movieUrlInput}
              onChange={(e) => setMovieUrlInput(e.target.value)}
              placeholder="Direct public-domain / MP4 / WebM URL (https://...)"
              className="md:col-span-6 rounded-xl bg-white/5 border border-white/10 px-3.5 py-2.5 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400/70"
            />
            <div className="md:col-span-3 flex gap-2">
              <button
                type="submit"
                className="flex-1 py-2.5 px-3 rounded-xl bg-gradient-to-r from-pink-500 to-purple-600 text-xs font-semibold text-white hover:brightness-110 cursor-pointer"
              >
                Load for Both
              </button>
              <button
                type="button"
                onClick={() => {
                  const title = 'Big Buck Bunny (Open Movie)';
                  setMovieTitleInput(title);
                  setMovieUrlInput(SAMPLE_CC_URL);
                  socket?.emit('movie:load', {
                    title,
                    sourceType: 'url',
                    mediaUrl: SAMPLE_CC_URL,
                  });
                  if (isNativeAndroid) {
                    setNativeTitle(title);
                    void TogetherLibVlc.loadUrlMedia({ url: SAMPLE_CC_URL, autoFullscreen: true });
                  }
                }}
                className="px-3 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-sky-200 cursor-pointer shrink-0"
                title="Load Creative Commons sample video"
              >
                Sample
              </button>
            </div>
          </form>
        )}

        {sourceMode === 'local' && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-white/[0.03] border border-white/10 p-4">
            <div className="space-y-1">
              <p className="text-sm font-bold text-white">
                {isNativeAndroid
                  ? '1-Phone Stream: Only You Pick, Both Watch Live'
                  : 'Play your own local video file (never uploaded)'}
              </p>
              <p className="text-xs text-slate-300/80">
                {isNativeAndroid
                  ? 'Pick any movie or series from YOUR phone — it automatically plays live on your partner’s phone too (she does NOT need the file!).'
                  : 'Both of you choose the same MP4/WebM file on your own devices; TOGETHER syncs Play, Pause, and Seek timestamps securely.'}
              </p>
              {localFileName && (
                <p className="text-xs text-emerald-300 font-semibold">
                  Loaded: {localFileName}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isNativeAndroid ? (
                <>
                  <button
                    type="button"
                    onClick={() => void handlePickNativeAndroidMovie()}
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-gradient-to-r from-pink-500 to-purple-600 text-xs sm:text-sm font-bold text-white hover:brightness-110 cursor-pointer shadow-md"
                  >
                    <FolderOpen className="h-4 w-4" />
                    {effectiveNativeTitle ? 'Pick Another Movie / Series' : 'Pick & Stream Movie'}
                  </button>
                  {effectiveNativeTitle && (
                    <button
                      type="button"
                      onClick={() => void handleCloseNativePlayer()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-rose-500/20 border border-rose-400/30 text-xs font-semibold text-rose-200 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" /> Close
                    </button>
                  )}
                </>
              ) : (
                <>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="video/*"
                    onChange={handlePickLocalFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 text-xs font-semibold text-white hover:brightness-110 cursor-pointer"
                  >
                    <FolderOpen className="h-4 w-4" />
                    Choose Video File
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {sourceMode === 'watchparty' && (
          <form
            onSubmit={handleStartWatchParty}
            className="rounded-2xl bg-white/[0.03] border border-white/10 p-3.5 space-y-3"
          >
            <div className="flex items-start gap-2 text-xs text-slate-300">
              <ShieldCheck className="h-4 w-4 text-sky-300 shrink-0 mt-0.5" />
              <span>
                <strong>DRM-Safe Watch-Party:</strong> For protected streaming apps (Netflix, Prime,
                etc.), we never bypass DRM. Use this shared timer + 3-2-1 countdown to hit Play at
                the exact same second.
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <input
                type="text"
                value={movieTitleInput}
                onChange={(e) => setMovieTitleInput(e.target.value)}
                placeholder="Show or Movie Title"
                className="sm:col-span-6 rounded-xl bg-white/5 border border-white/10 px-3.5 py-2 text-xs text-white"
              />
              <input
                type="number"
                min={1}
                max={600}
                value={watchPartyMins}
                onChange={(e) => setWatchPartyMins(e.target.value)}
                placeholder="Minutes"
                className="sm:col-span-3 rounded-xl bg-white/5 border border-white/10 px-3.5 py-2 text-xs text-white"
              />
              <button
                type="submit"
                className="sm:col-span-3 py-2 px-3 rounded-xl bg-gradient-to-r from-pink-500 to-sky-500 text-xs font-semibold text-white cursor-pointer"
              >
                Set Watch-Party
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Main Cinema Stage + Optional Side Chat */}
      <div className={`grid gap-5 ${showSideChat ? 'lg:grid-cols-12' : 'grid-cols-1'}`}>
        <div
          ref={stageRef}
          className={
            isFullscreen
              ? 'fixed inset-0 z-[100] bg-black flex flex-col justify-between overflow-hidden'
              : `${showSideChat ? 'lg:col-span-7' : ''} min-w-0 w-full glass-panel rounded-3xl overflow-hidden flex flex-col`
          }
        >
          {/* Cinema Top Info Strip (hidden automatically in fullscreen when controls auto-fade) */}
          {(!isFullscreen || fsControlsVisible) && (
          <div className="px-4 py-2.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-2 bg-[#0b0618]/90 z-20">
            <div className="flex items-center gap-2 min-w-0">
              <Film className="h-4 w-4 text-pink-300 shrink-0" />
              <span className="text-xs sm:text-sm font-bold text-white truncate">
                {playback.title || 'No movie loaded yet'}
              </span>
              <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full bg-white/10 text-slate-300">
                {playback.status}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              {partner ? (
                <span className="text-slate-300 hidden sm:inline">
                  {partner.isOnline
                    ? partnerProgress && Date.now() - partnerProgress.timestamp < 8000
                      ? `${partner.name}: ${formatClock(partnerProgress.positionSec)}`
                      : `${partner.name} connected`
                    : `${partner.name} offline`}
                </span>
              ) : (
                <span className="text-slate-400">Waiting for partner</span>
              )}

              {driftSec !== null && (
                <span
                  className={`px-2 py-0.5 rounded-full font-medium ${
                    driftSec <= 1.2
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/25'
                      : 'bg-amber-500/15 text-amber-200 border border-amber-400/25'
                  }`}
                >
                  {driftSec <= 1.2 ? 'In Sync' : `${driftSec.toFixed(1)}s drift`}
                </span>
              )}

              {/* Fullscreen Quick Mic + Chat Pop-up Pills */}
              {isFullscreen && (
                <div className="flex items-center gap-1.5 ml-1">
                  <button
                    type="button"
                    onClick={() => (micOn ? onToggleMute() : onTurnMicOn())}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer ${
                      !micOn
                        ? 'bg-white/10 border-white/20 text-slate-200'
                        : muted
                          ? 'bg-amber-500/20 border-amber-400/40 text-amber-100'
                          : 'bg-emerald-500/25 border-emerald-400/45 text-emerald-100'
                    }`}
                  >
                    {muted || !micOn ? <MicOff className="h-3 w-3" /> : <Mic className="h-3 w-3" />}
                    {!micOn ? 'Mic Off' : muted ? 'Muted' : partnerSpeaking ? 'Live · Talking' : 'Mic Live'}
                  </button>
                  {micOn && (
                    <button
                      type="button"
                      onClick={onTurnMicOff}
                      title="Disconnect Mic"
                      className="p-1 rounded-full bg-rose-500/25 border border-rose-400/40 text-rose-100 cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const next = !fsChatOpen;
                      setFsChatOpen(next);
                      if (next) onMarkChatRead();
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer ${
                      fsChatOpen
                        ? 'bg-pink-500 text-white border-pink-300'
                        : 'bg-purple-600/80 border-pink-400/40 text-white'
                    }`}
                  >
                    <MessageCircleHeart className="h-3 w-3" />
                    Chat {unreadCount > 0 ? `(${unreadCount})` : ''}
                  </button>
                </div>
              )}
            </div>
          </div>
          )}

          {/* Video Screen / Watch-Party Clock */}
          <div
            onClick={() => {
              if (isFullscreen) {
                if (fsControlsVisible && !fsChatOpen) setFsControlsVisible(false);
                else bumpFsControls();
              }
            }}
            className={`relative bg-black flex items-center justify-center ${
              isFullscreen ? 'flex-1 min-h-0 w-full' : 'aspect-video'
            }`}
          >
            {videoLoading && activeVideoSrc && !videoError && (
              <div className="absolute inset-0 z-10 pointer-events-none flex items-center justify-center">
                <span className="px-3.5 py-1.5 rounded-full bg-[#120724]/90 border border-pink-400/35 text-xs text-pink-100">
                  Loading video...
                </span>
              </div>
            )}

            {/* Incoming chat mini toast in fullscreen when chat drawer is closed */}
            {isFullscreen && !fsChatOpen && fsToastMsg && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setFsToastMsg(null);
                  setFsChatOpen(true);
                  setFsControlsVisible(true);
                }}
                className="absolute top-3 right-3 z-30 max-w-xs rounded-2xl bg-[#140829]/90 border border-pink-400/45 px-3.5 py-2 text-left shadow-xl cursor-pointer"
              >
                <p className="text-[11px] font-bold text-pink-200">{fsToastMsg.sender}</p>
                <p className="text-xs text-white truncate">{fsToastMsg.body}</p>
              </button>
            )}

            {/* Floating Mini Chat Pop-up inside Fullscreen */}
            {isFullscreen && fsChatOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute top-3 right-3 z-30 w-[min(90vw,330px)] max-h-[68vh] flex flex-col rounded-2xl bg-[#120724]/92 border border-pink-400/40 shadow-2xl overflow-hidden"
              >
                <div className="px-3 py-2 border-b border-white/10 flex items-center justify-between gap-2 bg-purple-950/60">
                  <span className="text-xs font-bold text-pink-200 flex items-center gap-1.5">
                    <MessageCircleHeart className="h-3.5 w-3.5" />
                    Live Chat {partnerTyping ? '· typing...' : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => setFsChatOpen(false)}
                    className="p-1 rounded-lg bg-white/10 text-slate-200 hover:text-white cursor-pointer"
                    aria-label="Close chat pop-up"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5 min-h-[110px] max-h-[210px]">
                  {messages.slice(-25).map((m) => {
                    const isSelf = m.senderId === user.id;
                    return (
                      <div
                        key={m.id}
                        className={`rounded-xl px-2.5 py-1.5 text-xs ${
                          isSelf
                            ? 'ml-6 bg-sky-500/20 border border-sky-400/30 text-sky-50'
                            : 'mr-6 bg-pink-500/20 border border-pink-400/30 text-pink-50'
                        }`}
                      >
                        <span className="font-bold text-[10px] opacity-80 mr-1.5">
                          {isSelf ? 'You' : partner?.name || 'Partner'}:
                        </span>
                        <span className="break-words">{m.body}</span>
                      </div>
                    );
                  })}
                  <div ref={fsChatEndRef} />
                </div>

                <div className="px-2.5 py-1.5 border-t border-white/10 flex items-center gap-1 overflow-x-auto">
                  {FS_QUICK_EMOJIS.map((em) => (
                    <button
                      key={em}
                      type="button"
                      onClick={() => void onSendMessage(em, 'text')}
                      className="px-2 py-0.5 rounded-lg bg-white/10 hover:bg-pink-500/30 text-xs cursor-pointer shrink-0"
                    >
                      {em}
                    </button>
                  ))}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const text = fsDraft.trim();
                    if (!text) return;
                    setFsDraft('');
                    void onSendMessage(text, 'text');
                  }}
                  className="p-2 border-t border-white/10 flex items-center gap-1.5 bg-black/30"
                >
                  <input
                    type="text"
                    value={fsDraft}
                    onChange={(e) => setFsDraft(e.target.value)}
                    placeholder="Message..."
                    className="flex-1 min-w-0 rounded-xl bg-white/10 border border-white/15 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:border-pink-400"
                  />
                  <button
                    type="submit"
                    className="px-2.5 py-1.5 rounded-xl bg-pink-500 text-white text-xs font-semibold cursor-pointer shrink-0"
                    aria-label="Send message"
                  >
                    <Send className="h-3.5 w-3.5" />
                  </button>
                </form>
              </div>
            )}
            {countdownLeft !== null && (
              <div className="absolute inset-0 z-20 bg-black/85 flex flex-col items-center justify-center">
                <span className="text-xs uppercase tracking-widest text-pink-300 mb-2">
                  Press Play Together In
                </span>
                <span className="text-6xl font-extrabold text-white">
                  {countdownLeft}
                </span>
              </div>
            )}

            {playback.sourceType === 'watchparty' ? (
              <div className="text-center p-6 space-y-4">
                <div className="mx-auto h-16 w-16 rounded-2xl bg-gradient-to-br from-pink-500/20 to-sky-500/20 border border-white/10 flex items-center justify-center">
                  <Timer className="h-8 w-8 text-sky-300" />
                </div>
                <div>
                  <p className="text-xs uppercase tracking-widest text-pink-300 font-semibold">
                    Synchronized Watch-Party Clock
                  </p>
                  <p className="text-4xl sm:text-5xl font-mono font-extrabold text-white mt-2">
                    {formatClock(localPos)}
                  </p>
                  <p className="text-xs text-slate-400 mt-1">
                    of {formatClock(effectiveDuration)} · {playback.title || 'External Stream'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => socket?.emit('movie:countdown', { seconds: 3 })}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-pink-500 to-purple-600 text-xs font-semibold text-white cursor-pointer"
                >
                  <Sparkles className="h-4 w-4" />
                  Start 3-2-1 Synced Countdown
                </button>
              </div>
            ) : isNativeAndroid && effectiveNativeTitle ? (
              <div className="text-center p-6 max-w-md space-y-3">
                <Film className="h-10 w-10 text-pink-300 mx-auto" />
                <p className="text-sm font-bold text-white">{effectiveNativeTitle}</p>
                {(hostStream || remoteStream) && (
                  <p className="text-[11px] font-semibold text-emerald-300">
                    {hostStream
                      ? `Streaming live to ${partner?.name || 'your partner'} (${streamStatus === 'p2p' ? 'Direct P2P' : 'Live Relay'}) — she doesn't need the file!`
                      : `Watching ${partner?.name || "your partner"}'s live movie stream (${streamStatus === 'p2p' ? 'Direct P2P' : 'Live Relay'})`}
                  </p>
                )}
                <p className="text-xs text-slate-300">
                  Tap below for horizontal fullscreen with timeline, live Mic &amp; Chat pop-up.
                </p>
                <button
                  type="button"
                  onClick={() => void TogetherLibVlc.toggleFullscreen()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-pink-500 to-purple-600 text-xs font-bold text-white cursor-pointer"
                >
                  <Maximize2 className="h-4 w-4" /> Horizontal Fullscreen
                </button>
              </div>
            ) : isNativeAndroid && playback.sourceType === 'url' && playback.mediaUrl ? (
              <div className="text-center p-6 max-w-md space-y-3">
                <Globe className="h-10 w-10 text-sky-300 mx-auto" />
                <p className="text-sm font-bold text-white">{playback.title || 'Shared Video Link'}</p>
                <p className="text-xs text-slate-300">
                  Tap below to launch this movie link in horizontal fullscreen with live Mic &amp; Chat.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    const title = playback.title || 'Shared Video Link';
                    setNativeTitle(title);
                    void TogetherLibVlc.loadUrlMedia({ url: playback.mediaUrl, autoFullscreen: true });
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-pink-500 to-purple-600 text-xs font-bold text-white cursor-pointer"
                >
                  <Play className="h-4 w-4" /> Watch in Horizontal Fullscreen
                </button>
              </div>
            ) : activeVideoSrc ? (
              <video
                ref={videoRef}
                src={activeVideoSrc}
                playsInline
                preload="auto"
                onLoadStart={() => setVideoLoading(true)}
                onLoadedData={() => setVideoLoading(false)}
                onCanPlay={() => setVideoLoading(false)}
                onLoadedMetadata={(e) => {
                  const v = e.currentTarget;
                  setVideoLoading(false);
                  if (v.videoWidth === 0 && v.videoHeight === 0) {
                    setVideoError(
                      'Video track could not be decoded by this browser (MKV/HEVC). Use MP4/WebM or VLC Sync Mode.'
                    );
                  }
                  setLocalDuration(v.duration || 0);
                  v.volume = videoVolume;
                  v.muted = videoMuted;
                  if (playback.positionSec > 1) {
                    v.currentTime = playback.positionSec;
                  }
                }}
                onTimeUpdate={(e) => {
                  const now = Date.now();
                  if (now - lastTimeTickUiRef.current >= 850) {
                    lastTimeTickUiRef.current = now;
                    setLocalPos(e.currentTarget.currentTime);
                  }
                }}
                onPlay={(e) => {
                  setVideoLoading(false);
                  if (Date.now() < suppressLocalUntilRef.current) return;
                  emitControl('play', e.currentTarget.currentTime);
                }}
                onPause={(e) => {
                  if (Date.now() < suppressLocalUntilRef.current) return;
                  emitControl('pause', e.currentTarget.currentTime);
                }}
                onSeeked={(e) => {
                  if (Date.now() < suppressLocalUntilRef.current) return;
                  emitControl('seek', e.currentTarget.currentTime);
                }}
                onError={(e) => {
                  setVideoLoading(false);
                  const code = e.currentTarget.error?.code;
                  if (code === 4) {
                    setVideoError(
                      isCapacitorNative()
                        ? 'This video format/codec (MKV/HEVC) is unsupported here. Tap "Open in Phone Video" below!'
                        : 'This video format/codec is not supported by your browser (for example MKV/HEVC). Use MP4/WebM here or VLC Sync Mode.'
                    );
                  } else {
                    setVideoError(
                      'Unable to load video stream. Check that the URL allows direct playback or select a local MP4/WebM file.'
                    );
                  }
                }}
                className="w-full h-full max-w-full max-h-full object-contain"
              />
            ) : (
              <div className="text-center p-6 max-w-md space-y-2">
                <Film className="h-10 w-10 text-pink-300/60 mx-auto" />
                <p className="text-sm font-semibold text-white">
                  {playback.sourceType === 'local'
                    ? `Partner loaded "${playback.title || 'Movie'}" — tap Pick Movie / Series above`
                    : 'Pick any movie / series above, paste a video link, or use App Timer'}
                </p>
                <p className="text-xs text-slate-400">
                  Tip: Open any video and it will launch in smooth horizontal fullscreen with live Mic &amp; Chat pop-up.
                </p>
              </div>
            )}
          </div>

          {videoError && (
            <div className="px-4 py-2.5 bg-rose-500/15 border-t border-rose-400/25 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-200 z-20">
              <div className="flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{videoError}</span>
              </div>
              {isCapacitorNative() && onOpenPhoneVideo && (
                <button
                  type="button"
                  onClick={() => {
                    if (isFullscreen) void toggleFullscreen();
                    onOpenPhoneVideo();
                  }}
                  className="px-3 py-1 rounded-lg bg-pink-500 text-white font-semibold text-xs cursor-pointer shrink-0"
                >
                  Open in Phone Video
                </button>
              )}
            </div>
          )}

          {syncNotice && (
            <div className="px-4 py-2 bg-sky-500/15 border-t border-sky-400/25 text-xs text-sky-200">
              {syncNotice}
            </div>
          )}

          {/* Custom Synced Control Deck */}
          {(!isFullscreen || fsControlsVisible) && (
          <div className="p-3.5 sm:p-4 bg-[#0b0618]/92 border-t border-white/10 space-y-3 z-20">
            {/* Scrubber */}
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-[11px] font-mono text-slate-300 w-12 shrink-0 text-right">
                {formatClock(localPos)}
              </span>
              <input
                type="range"
                min={0}
                max={Math.max(1, effectiveDuration)}
                step={0.5}
                value={Math.min(localPos, Math.max(1, effectiveDuration))}
                onChange={(e) => handleScrub(Number(e.target.value))}
                className="flex-1 min-w-0 accent-pink-500 cursor-pointer"
                aria-label="Seek video position"
              />
              <span className="text-[11px] font-mono text-slate-400 w-12 shrink-0">
                {formatClock(effectiveDuration)}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handlePlayPauseToggle}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-pink-500 to-purple-600 text-xs font-semibold text-white hover:brightness-110 cursor-pointer"
                >
                  {playback.status === 'playing' ? (
                    <>
                      <Pause className="h-3.5 w-3.5" /> Pause
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5" /> Play
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => handleSeekBy(-10)}
                  className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 cursor-pointer"
                  title="Back 10 seconds"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleSeekBy(10)}
                  className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 cursor-pointer"
                  title="Forward 10 seconds"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleManualResync}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-xs font-medium text-sky-200 cursor-pointer"
                  title="Push your timestamp to resync partner"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Resync
                </button>
              </div>

              <div className="flex items-center gap-2">
                {playback.sourceType !== 'watchparty' && (
                  <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/5 border border-white/10">
                    <button
                      type="button"
                      onClick={() => {
                        const next = !videoMuted;
                        setVideoMuted(next);
                        if (videoRef.current) videoRef.current.muted = next;
                      }}
                      className="text-slate-300 hover:text-white cursor-pointer"
                    >
                      {videoMuted || videoVolume === 0 ? (
                        <VolumeX className="h-3.5 w-3.5 text-rose-300" />
                      ) : (
                        <Volume2 className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={videoMuted ? 0 : videoVolume}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setVideoVolume(v);
                        setVideoMuted(v === 0);
                        if (videoRef.current) {
                          videoRef.current.volume = v;
                          videoRef.current.muted = v === 0;
                        }
                      }}
                      className="w-16 accent-sky-400 cursor-pointer"
                      aria-label="Movie volume"
                    />
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => void toggleFullscreen()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-gradient-to-r from-pink-500/80 to-purple-600/80 hover:brightness-110 text-xs font-semibold text-white cursor-pointer"
                  title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
                >
                  {isFullscreen ? (
                    <>
                      <Minimize2 className="h-3.5 w-3.5" /> Exit
                    </>
                  ) : (
                    <>
                      <Maximize2 className="h-3.5 w-3.5" /> Fullscreen
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
          )}
        </div>

        {/* Docked Live Chat while watching */}
        {showSideChat && (
          <div className="lg:col-span-5">
            <ChatPanel
              user={user}
              partner={partner}
              messages={messages}
              loading={chatLoading}
              partnerTyping={partnerTyping}
              onSendMessage={onSendMessage}
              onTypingChange={onTypingChange}
            />
          </div>
        )}
      </div>

      {/* Helpful time note */}
      <div className="flex items-center gap-2 text-[11px] text-slate-400 px-1">
        <Clock className="h-3.5 w-3.5 text-purple-300" />
        <span>
          Sync automatically ignores sub-second network jitter and pauses bounce echoes so both
          players stay smooth.
        </span>
      </div>
    </div>
  );
}
