import { useEffect, useMemo, useRef, useState } from 'react';
import { registerPlugin } from '@capacitor/core';
import type { Socket } from 'socket.io-client';
import {
  Check,
  Copy,
  FolderOpen,
  KeyRound,
  Maximize2,
  MonitorPlay,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  Smartphone,
  Terminal,
  Unplug,
  X,
} from 'lucide-react';
import { api } from '../api';
import { getServerBaseUrl, isCapacitorNative } from '../utils/serverConfig';
import type { RoomMember, User, VlcBridgePeerState, ChatMessage } from '../types';

interface TogetherLibVlcPluginInterface {
  pickAndLoadMedia(): Promise<{ title: string }>;
  play(): Promise<void>;
  pause(): Promise<void>;
  seekTo(opts: { positionSec: number }): Promise<void>;
  toggleFullscreen(): Promise<{ fullscreen: boolean }>;
  closePlayer(): Promise<void>;
  syncOverlayState(opts: {
    micOn: boolean;
    muted: boolean;
    partnerSpeaking: boolean;
    unreadCount: number;
    messages: { id: string; sender: string; body: string; isSelf: boolean }[];
  }): Promise<void>;
  addListener(
    eventName: 'vlcState',
    cb: (data: { state: 'playing' | 'paused' | 'stopped'; positionSec: number; durationSec: number }) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    eventName: 'vlcUiAction',
    cb: (data: { action: 'toggleMic' | 'turnMicOff' | 'sendChat' | 'markChatRead' | 'videoError'; body?: string }) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

const TogetherLibVlc = registerPlugin<TogetherLibVlcPluginInterface>('TogetherLibVlc');

interface VlcSyncPanelProps {
  user: User;
  roomId: string;
  partner?: RoomMember;
  socket: Socket | null;
  messages: ChatMessage[];
  unreadCount: number;
  micOn: boolean;
  muted: boolean;
  partnerSpeaking: boolean;
  onTurnMicOn: () => void;
  onTurnMicOff: () => void;
  onToggleMute: () => void;
  onSendMessage: (body: string, kind: 'text' | 'goodnight') => Promise<void>;
  onMarkChatRead: () => void;
  onOpenMovieRoom: () => void;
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

function VlcPeerCard({
  label,
  bridge,
  ownerName,
}: {
  label: string;
  bridge?: VlcBridgePeerState;
  ownerName: string;
}) {
  const connected = Boolean(bridge?.connected);

  return (
    <div
      className={`rounded-2xl border p-4 space-y-2.5 ${
        connected
          ? 'bg-emerald-500/[0.06] border-emerald-400/30'
          : 'bg-white/[0.02] border-white/10'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">{label}</p>
          <p className="text-sm font-bold text-white">{ownerName}</p>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-full ${
            connected
              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/30'
              : 'bg-white/5 text-slate-400 border border-white/10'
          }`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${connected ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'}`} />
          {connected ? 'VLC Connected' : 'Not Connected'}
        </span>
      </div>

      {connected && bridge ? (
        <div className="rounded-xl bg-black/35 border border-white/10 px-3 py-2.5 space-y-1 text-xs">
          <div className="flex items-center justify-between text-slate-300">
            <span className="truncate font-medium text-pink-200">
              {bridge.mediaTitle || 'No movie opened in VLC yet'}
            </span>
            <span className="uppercase text-[10px] px-2 py-0.5 rounded bg-white/10 text-slate-200 shrink-0 ml-2">
              {bridge.state}
            </span>
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
            <span>{bridge.deviceName}</span>
            <span>
              {formatClock(bridge.positionSec)}
              {bridge.durationSec > 0 ? ` / ${formatClock(bridge.durationSec)}` : ''}
            </span>
          </div>
        </div>
      ) : (
        <p className="text-xs text-slate-400">
          Connect VLC using the button below to sync playback automatically.
        </p>
      )}
    </div>
  );
}

export function VlcSyncPanel({
  user,
  roomId,
  partner,
  socket,
  messages,
  unreadCount,
  micOn,
  muted,
  partnerSpeaking,
  onTurnMicOn,
  onTurnMicOff,
  onToggleMute,
  onSendMessage,
  onMarkChatRead,
  onOpenMovieRoom,
}: VlcSyncPanelProps) {
  const isNativeAndroid = isCapacitorNative();
  const isDesktopApp = Boolean(typeof window !== 'undefined' && window.togetherDesktop?.isDesktopApp);
  const isAndroidBrowser = !isNativeAndroid && typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);

  const [bridges, setBridges] = useState<Record<string, VlcBridgePeerState>>({});
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<'code' | 'cmd' | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Android LibVLC local playback state
  const [androidVlcTitle, setAndroidVlcTitle] = useState<string | null>(null);
  const [androidVlcState, setAndroidVlcState] = useState<'playing' | 'paused' | 'stopped'>('paused');
  const [androidVlcPos, setAndroidVlcPos] = useState(0);
  const [androidVlcDur, setAndroidVlcDur] = useState(0);

  const suppressLocalUntilRef = useRef(0);
  const lastAndroidPosRef = useRef(0);
  const lastAndroidStateRef = useRef<'playing' | 'paused' | 'stopped'>('paused');
  const lastHeartbeatRef = useRef(0);
  const androidTitleRef = useRef<string | null>(null);
  androidTitleRef.current = androidVlcTitle;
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

  useEffect(() => {
    api
      .getVlcStatus()
      .then((data) => setBridges(data.bridges || {}))
      .catch(() => undefined);
  }, [roomId]);

  useEffect(() => {
    if (!socket) return;
    const handleRoomState = (payload: { roomId: string; bridges: Record<string, VlcBridgePeerState> }) => {
      if (payload.roomId !== roomId) return;
      setBridges(payload.bridges || {});
    };
    socket.on('vlc:room_state', handleRoomState);
    socket.emit('vlc:request_state');
    return () => {
      socket.off('vlc:room_state', handleRoomState);
    };
  }, [socket, roomId]);

  // Android Embedded LibVLC listener & remote sync receiver
  useEffect(() => {
    if (!isNativeAndroid) return;
    let handle: { remove: () => Promise<void> } | null = null;

    void TogetherLibVlc.addListener('vlcState', (data) => {
      setAndroidVlcState(data.state);
      setAndroidVlcPos(data.positionSec);
      setAndroidVlcDur(data.durationSec);

      if (!androidTitleRef.current || !socket?.connected) return;
      if (Date.now() < suppressLocalUntilRef.current) {
        lastAndroidPosRef.current = data.positionSec;
        lastAndroidStateRef.current = data.state;
        return;
      }

      const prevState = lastAndroidStateRef.current;
      const prevPos = lastAndroidPosRef.current;
      let action: 'play' | 'pause' | 'seek' | 'heartbeat' | null = null;

      if (data.state !== prevState && (data.state === 'playing' || data.state === 'paused')) {
        action = data.state === 'playing' ? 'play' : 'pause';
      } else if (Math.abs(data.positionSec - prevPos) > 2.2) {
        action = 'seek';
      } else if (Date.now() - lastHeartbeatRef.current > 2500) {
        action = 'heartbeat';
      }

      lastAndroidPosRef.current = data.positionSec;
      lastAndroidStateRef.current = data.state;

      if (action) {
        lastHeartbeatRef.current = Date.now();
        socket.emit('vlc:event', {
          source: 'android_libvlc',
          action,
          state: data.state,
          positionSec: data.positionSec,
          durationSec: data.durationSec,
          rate: 1,
          mediaTitle: androidTitleRef.current,
        });
      }
    }).then((h) => {
      handle = h;
    });

    return () => {
      void handle?.remove();
    };
  }, [isNativeAndroid, socket]);

  // Listen for native fullscreen Mic + Chat overlay actions & keep native overlay synced
  useEffect(() => {
    if (!isNativeAndroid) return;
    let handle: { remove: () => Promise<void> } | null = null;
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
        setFeedback(data.body);
      }
    }).then((h) => {
      handle = h;
    });
    return () => {
      void handle?.remove();
    };
  }, [isNativeAndroid]);

  useEffect(() => {
    if (!isNativeAndroid || !androidVlcTitle) return;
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
  }, [isNativeAndroid, androidVlcTitle, messages, unreadCount, micOn, muted, partnerSpeaking, user.id, partner?.name]);

  // Apply incoming vlc:sync to Android LibVLC when active
  useEffect(() => {
    if (!isNativeAndroid || !socket) return;
    const handleSync = async (payload: {
      originDeviceId?: string;
      action: string;
      state: 'playing' | 'paused' | 'stopped';
      positionSec: number;
      serverTimestamp?: number;
    }) => {
      if (!androidTitleRef.current) return;
      if (payload.originDeviceId === `android-libvlc-${user.id}`) return;

      const latencySec =
        payload.state === 'playing' && payload.serverTimestamp
          ? Math.max(0, Math.min(2.0, (Date.now() - payload.serverTimestamp) / 1000))
          : 0;
      const targetPos = Math.max(0, (payload.positionSec || 0) + latencySec);
      const drift = Math.abs(lastAndroidPosRef.current - targetPos);

      if (payload.action === 'heartbeat') {
        let mutated = false;
        if (payload.state === 'playing' && lastAndroidStateRef.current !== 'playing') {
          suppressLocalUntilRef.current = Date.now() + 900;
          await TogetherLibVlc.play();
          mutated = true;
        } else if (payload.state === 'paused' && lastAndroidStateRef.current === 'playing') {
          suppressLocalUntilRef.current = Date.now() + 900;
          await TogetherLibVlc.pause();
          mutated = true;
        }
        if (drift > 2.2) {
          suppressLocalUntilRef.current = Date.now() + 900;
          await TogetherLibVlc.seekTo({ positionSec: targetPos });
          mutated = true;
        }
        if (mutated) lastAndroidPosRef.current = targetPos;
        return;
      }

      suppressLocalUntilRef.current = Date.now() + 900;
      if (payload.action === 'play') {
        if (drift > 1.5) await TogetherLibVlc.seekTo({ positionSec: targetPos });
        await TogetherLibVlc.play();
      } else if (payload.action === 'pause') {
        await TogetherLibVlc.pause();
        if (drift > 0.8) await TogetherLibVlc.seekTo({ positionSec: targetPos });
      } else if (payload.action === 'seek' || payload.action === 'resync') {
        await TogetherLibVlc.seekTo({ positionSec: targetPos });
      }
      lastAndroidPosRef.current = targetPos;
    };

    socket.on('vlc:sync', handleSync);
    return () => {
      socket.off('vlc:sync', handleSync);
    };
  }, [isNativeAndroid, socket, user.id]);

  const selfBridge = bridges[user.id];
  const partnerBridge = partner ? bridges[partner.id] : undefined;

  const syncInfo = useMemo(() => {
    if (selfBridge?.connected && partnerBridge?.connected) {
      const drift = Math.abs(selfBridge.positionSec - partnerBridge.positionSec);
      const stateMatch = selfBridge.state === partnerBridge.state;
      if (stateMatch && drift <= 1.8) {
        return {
          label: `Synchronized (${drift.toFixed(1)}s offset)`,
          tone: 'bg-emerald-500/15 border-emerald-400/30 text-emerald-200',
        };
      }
      return {
        label: `Out of sync (${drift.toFixed(1)}s · ${selfBridge.state} vs ${partnerBridge.state})`,
        tone: 'bg-amber-500/15 border-amber-400/30 text-amber-200',
      };
    }
    if (selfBridge?.connected || partnerBridge?.connected) {
      return {
        label: '1 player connected · Waiting for partner',
        tone: 'bg-sky-500/15 border-sky-400/30 text-sky-200',
      };
    }
    return {
      label: 'Ready to connect VLC',
      tone: 'bg-white/5 border-white/10 text-slate-300',
    };
  }, [selfBridge, partnerBridge]);

  const serverOrigin =
    getServerBaseUrl() || (typeof window !== 'undefined' ? window.location.origin : 'http://localhost:4000');
  const bridgeCommand = pairingCode
    ? `node src\\index.js --pair ${pairingCode} --server ${serverOrigin}`
    : '';

  async function handleOneClickDesktopVlc() {
    if (!window.togetherDesktop) return;
    setBusy(true);
    setFeedback(null);
    try {
      const data = await api.generateVlcPairingCode();
      const res = await window.togetherDesktop.startVlcSync({
        pairingCode: data.pairingCode,
        serverUrl: serverOrigin,
      });
      if (!res.ok) {
        throw new Error(res.error || 'Could not launch Windows VLC.');
      }
      setFeedback('Windows VLC launched and paired! Open your movie inside VLC now.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to start VLC Sync.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePickAndPlayDesktopVlc() {
    if (!window.togetherDesktop) return;
    setBusy(true);
    setFeedback(null);
    try {
      const data = await api.generateVlcPairingCode();
      const res = await window.togetherDesktop.pickAndPlayVlcMovie({
        pairingCode: data.pairingCode,
        serverUrl: serverOrigin,
      });
      if (res.canceled) {
        return;
      }
      if (!res.ok) {
        throw new Error(res.error || 'Could not open movie in VLC.');
      }
      setFeedback(`Playing "${res.fileName}" in VLC! Your partner received a Watch Together invite.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to open movie in VLC.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAndroidOpenLibVlc() {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await TogetherLibVlc.pickAndLoadMedia();
      setAndroidVlcTitle(res.title);
      setAndroidVlcState('playing');
      setAndroidVlcPos(0);
      socket?.emit('vlc:event', {
        source: 'android_libvlc',
        action: 'play',
        state: 'playing',
        positionSec: 0,
        durationSec: 0,
        mediaTitle: res.title,
      });
      setFeedback(`Playing "${res.title}" — tap Fullscreen to watch in landscape with live Chat & Mic!`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Canceled';
      if (!msg.includes('No video selected')) {
        setFeedback(msg);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleAndroidCloseLibVlc() {
    await TogetherLibVlc.closePlayer().catch(() => undefined);
    setAndroidVlcTitle(null);
    socket?.emit('vlc:event', { source: 'android_libvlc', action: 'closed' });
  }

  async function handleGenerateCode() {
    setBusy(true);
    setFeedback(null);
    try {
      const data = await api.generateVlcPairingCode();
      setPairingCode(data.pairingCode);
      setExpiresAt(data.expiresAt);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not create pairing code.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDisconnectMyBridge() {
    setBusy(true);
    try {
      if (isDesktopApp && window.togetherDesktop) {
        await window.togetherDesktop.stopVlcSync();
      }
      if (isNativeAndroid && androidVlcTitle) {
        await handleAndroidCloseLibVlc();
      }
      const res = await api.disconnectVlcBridge();
      setBridges(res.bridges || {});
      setFeedback('Disconnected VLC from the room.');
    } finally {
      setBusy(false);
    }
  }

  async function copyText(text: string, which: 'code' | 'cmd') {
    await navigator.clipboard.writeText(text);
    setCopiedKey(which);
    setTimeout(() => setCopiedKey(null), 1800);
  }

  function sendVlcCommand(action: 'play' | 'pause' | 'seek' | 'resync', positionSec?: number) {
    if (isNativeAndroid && androidVlcTitle) {
      suppressLocalUntilRef.current = Date.now() + 900;
      if (action === 'play') void TogetherLibVlc.play();
      else if (action === 'pause') void TogetherLibVlc.pause();
      else if (action === 'seek' && positionSec !== undefined) void TogetherLibVlc.seekTo({ positionSec });
    }
    if (!socket?.connected) return;
    socket.emit('vlc:command', { action, positionSec });
    if (action === 'resync') {
      setFeedback('Manual resync signal sent to both players.');
      window.setTimeout(() => setFeedback(null), 2500);
    }
  }

  const currentPos = isNativeAndroid && androidVlcTitle
    ? androidVlcPos
    : selfBridge?.positionSec ?? partnerBridge?.positionSec ?? 0;

  return (
    <div className="space-y-5">
      {/* Sync Header & Status */}
      <section className="glass-panel rounded-3xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-2xl bg-gradient-to-br from-pink-500/25 to-purple-500/25 border border-pink-400/35 flex items-center justify-center">
              <MonitorPlay className="h-6 w-6 text-pink-300" />
            </div>
            <div>
              <h3 className="text-lg font-extrabold text-white">
                {isNativeAndroid ? 'Phone Video Sync (MKV & MP4)' : 'VLC Sync Mode'}
              </h3>
              <p className="text-xs text-slate-400">
                {isNativeAndroid
                  ? 'Pick the same saved movie on both phones — Play, Pause, Seek & Fullscreen stay synced!'
                  : 'Control playback directly in VLC—play, pause, and seek stay locked together.'}
              </p>
            </div>
          </div>

          <span className={`text-xs font-semibold px-3.5 py-1.5 rounded-full border ${syncInfo.tone}`}>
            {syncInfo.label}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <VlcPeerCard label="Your Player" bridge={selfBridge} ownerName={user.name} />
          <VlcPeerCard
            label="Partner Player"
            bridge={partnerBridge}
            ownerName={partner?.name || 'Partner'}
          />
        </div>

        {isNativeAndroid && androidVlcTitle && (
          <div className="rounded-2xl bg-black/40 border border-pink-400/25 p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs">
              <p className="font-bold text-white truncate">{androidVlcTitle}</p>
              <p className="text-slate-400 font-mono">
                {androidVlcState.toUpperCase()} · {formatClock(androidVlcPos)} / {formatClock(androidVlcDur)}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void TogetherLibVlc.toggleFullscreen()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-pink-500 to-purple-600 text-xs font-semibold text-white cursor-pointer"
              >
                <Maximize2 className="h-3.5 w-3.5" /> Fullscreen
              </button>
              <button
                type="button"
                onClick={() => void handleAndroidCloseLibVlc()}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-rose-500/20 text-xs text-rose-200 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" /> Close
              </button>
            </div>
          </div>
        )}

        {/* Shared Controls & Manual Resync */}
        <div className="rounded-2xl bg-black/35 border border-white/10 p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => sendVlcCommand('play', currentPos)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-pink-500 to-purple-600 text-xs font-semibold text-white cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" /> Play Both
            </button>
            <button
              type="button"
              onClick={() => sendVlcCommand('pause', currentPos)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer"
            >
              <Pause className="h-3.5 w-3.5" /> Pause Both
            </button>
            <button
              type="button"
              onClick={() => sendVlcCommand('seek', Math.max(0, currentPos - 10))}
              className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 cursor-pointer"
              title="Back 10 seconds"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => sendVlcCommand('seek', currentPos + 10)}
              className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 cursor-pointer"
              title="Forward 10 seconds"
            >
              <RotateCw className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => sendVlcCommand('resync', currentPos)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-xs font-semibold text-sky-200 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Manual Resync Now
          </button>
        </div>

        {feedback && (
          <div className="rounded-xl bg-sky-500/15 border border-sky-400/30 px-3.5 py-2 text-xs text-sky-200">
            {feedback}
          </div>
        )}
      </section>

      {/* Platform-Specific Instant Launch / Pairing */}
      <section className="glass-panel rounded-3xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="text-base font-bold text-white flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-pink-300" />
              {isNativeAndroid
                ? 'Choose Movie From Your Phone'
                : isDesktopApp
                  ? '1-Click Windows VLC Sync'
                  : 'Secure Local VLC Pairing (Windows)'}
            </h4>
            <p className="text-xs text-slate-400 mt-0.5">
              {isNativeAndroid
                ? 'Step 1: Both of you tap below and select the same movie file saved on your phone. Step 2: Tap Play Both and go Fullscreen!'
                : 'VLC binds strictly to 127.0.0.1 on your PC with a one-time random password—never exposed to the internet.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(selfBridge?.connected || androidVlcTitle) && (
              <button
                type="button"
                disabled={busy}
                onClick={handleDisconnectMyBridge}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-xs font-semibold text-rose-200 cursor-pointer"
              >
                <Unplug className="h-3.5 w-3.5" />
                Disconnect
              </button>
            )}

            {isNativeAndroid ? (
              <button
                type="button"
                disabled={busy}
                onClick={handleAndroidOpenLibVlc}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-gradient-to-r from-pink-500 to-purple-600 text-xs font-semibold text-white hover:brightness-110 cursor-pointer disabled:opacity-60"
              >
                <FolderOpen className="h-4 w-4" />
                {androidVlcTitle ? 'Change Movie File' : 'Pick Movie From Phone'}
              </button>
            ) : isDesktopApp ? (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handlePickAndPlayDesktopVlc}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-gradient-to-r from-pink-500 to-purple-600 text-xs font-semibold text-white hover:brightness-110 cursor-pointer disabled:opacity-60"
                >
                  <FolderOpen className="h-4 w-4" />
                  {busy ? 'Opening...' : 'Pick Movie & Play in VLC'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleOneClickDesktopVlc}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
                >
                  <MonitorPlay className="h-4 w-4 text-orange-300" />
                  Launch VLC Only
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={handleGenerateCode}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-pink-500 to-sky-500 text-xs font-semibold text-white hover:brightness-110 cursor-pointer disabled:opacity-60"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                {pairingCode ? 'New Pairing Code' : 'Generate Pairing Code'}
              </button>
            )}
          </div>
        </div>

        {!isDesktopApp && !isNativeAndroid && pairingCode && (
          <div className="rounded-2xl bg-black/40 border border-white/10 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-[10px] uppercase tracking-widest text-slate-400 block">
                  Single-Use Pairing Code (Expires{' '}
                  {expiresAt ? new Date(expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'in 5m'})
                </span>
                <span className="text-xl font-mono font-bold tracking-widest text-pink-200">
                  {pairingCode}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void copyText(pairingCode, 'code')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white cursor-pointer"
              >
                {copiedKey === 'code' ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedKey === 'code' ? 'Copied' : 'Copy Code'}
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-300 font-medium">
                <Terminal className="h-3.5 w-3.5 text-sky-300" />
                Run inside <code className="text-sky-200">together\vlc-bridge</code>:
              </div>
              <div className="flex items-center justify-between gap-2 rounded-xl bg-[#07040f] border border-white/10 px-3 py-2">
                <code className="text-[11px] text-sky-200 font-mono truncate">{bridgeCommand}</code>
                <button
                  type="button"
                  onClick={() => void copyText(bridgeCommand, 'cmd')}
                  className="text-xs text-slate-300 hover:text-white shrink-0 cursor-pointer"
                >
                  {copiedKey === 'cmd' ? 'Copied!' : 'Copy'}
                </button>
              </div>
            </div>
          </div>
        )}

        {isAndroidBrowser && (
          <div className="rounded-2xl bg-sky-500/[0.07] border border-sky-400/25 p-4 space-y-2.5 text-xs text-slate-200">
            <div className="flex items-start gap-3">
              <Smartphone className="h-4 w-4 text-sky-300 shrink-0 mt-0.5" />
              <div className="space-y-1.5 flex-1">
                <p className="font-semibold text-white">
                  Android Browser Detected — External VLC Is Restricted by Android
                </p>
                <p className="text-slate-300/85 leading-relaxed">
                  Standalone VLC for Android has no HTTP/RC remote API. Install{' '}
                  <strong>TOGETHER-Android.apk</strong> for built-in LibVLC playback, or use the
                  cross-synced <strong>Movie Room</strong> right here in your browser!
                </p>
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onOpenMovieRoom}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/35 text-xs font-semibold text-sky-100 transition cursor-pointer"
              >
                Open Cross-Synced Movie Room
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
