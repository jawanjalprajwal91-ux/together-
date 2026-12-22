import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Socket } from 'socket.io-client';
import {
  Bell,
  CalendarHeart,
  Check,
  Copy,
  Film,
  Globe,
  Heart,
  Home,
  KeyRound,
  Lock,
  LogOut,
  MessageCircleHeart,
  MonitorPlay,
  MoonStar,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Unplug,
  UserCheck,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { api } from '../api';
import { useMovieStream } from '../hooks/useMovieStream';
import { useVoiceChat } from '../hooks/useVoiceChat';
import { ChatPanel } from './ChatPanel';
import { JournalPanel } from './JournalPanel';
import { VlcSyncPanel } from './VlcSyncPanel';
import { VoiceBar } from './VoiceBar';
import { WatchRoomPanel } from './WatchRoomPanel';
import { playSoftChime, showBrowserNotification } from '../utils/sound';
import { isCapacitorNative } from '../utils/serverConfig';
import type { ActiveTab, ChatMessage, MoviePlaybackState, PrivateRoom, RoomExtras, RoomMember, User, VlcBridgePeerState } from '../types';

const EMOJI_OPTIONS = ['🌙', '✨', '🌸', '🪐', '🎧', '🍿', '💜', '🦋'];
const COLOR_OPTIONS = ['#ec4899', '#8b5cf6', '#38bdf8', '#f43f5e', '#a855f7', '#06b6d4'];

interface PrivateSpaceProps {
  user: User;
  room: PrivateRoom;
  socket: Socket | null;
  socketConnected: boolean;
  onUserUpdated: (user: User) => void;
  onRoomUpdated: (room: PrivateRoom | null) => void;
  onLogout: () => void;
}

function formatTogetherDays(togetherSince: string | null) {
  if (!togetherSince) return null;
  const start = new Date(`${togetherSince}T00:00:00`);
  if (Number.isNaN(start.getTime())) return null;
  const diff = Math.floor((Date.now() - start.getTime()) / (1000 * 60 * 60 * 24));
  return diff >= 0 ? diff + 1 : 0;
}

function formatLastSeen(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Recently';
  return date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function MemberCard({ member, fallbackLabel }: { member?: RoomMember; fallbackLabel: string }) {
  if (!member) {
    return (
      <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.02] p-4 flex items-center gap-3.5">
        <div className="h-12 w-12 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center text-slate-500">
          <UserCheck className="h-5 w-5" />
        </div>
        <div>
          <p className="text-sm font-semibold text-slate-300">{fallbackLabel}</p>
          <p className="text-xs text-slate-400">Share your invite code so your partner can join.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 flex items-center justify-between gap-3">
      <div className="flex items-center gap-3.5 min-w-0">
        <div className="relative shrink-0">
          <div
            className="h-12 w-12 rounded-2xl flex items-center justify-center text-2xl shadow-inner"
            style={{
              backgroundColor: `${member.avatarColor}28`,
              border: `1px solid ${member.avatarColor}66`,
            }}
          >
            {member.avatarEmoji}
          </div>
          <span
            className={`absolute -bottom-1 -right-1 h-3.5 w-3.5 rounded-full border-2 border-[#120a24] ${
              member.isOnline ? 'bg-emerald-400 shadow-[0_0_10px_#34d399]' : 'bg-slate-500'
            }`}
          />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <p className="text-sm font-bold text-white truncate">{member.name}</p>
            <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full bg-white/10 text-slate-300">
              {member.isSelf ? 'You' : 'Partner'}
            </span>
          </div>
          <p className="text-xs text-slate-300/75 truncate mt-0.5">
            {member.bio || (member.isOnline ? 'Connected to room' : `Last seen ${formatLastSeen(member.lastSeenAt)}`)}
          </p>
        </div>
      </div>

      <span
        className={`shrink-0 inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full ${
          member.isOnline
            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/25'
            : 'bg-white/5 text-slate-400 border border-white/10'
        }`}
      >
        <span className={`h-1.5 w-1.5 rounded-full ${member.isOnline ? 'bg-emerald-400' : 'bg-slate-500'}`} />
        {member.isOnline ? 'Online' : 'Offline'}
      </span>
    </div>
  );
}

export function PrivateSpace({
  user,
  room,
  socket,
  socketConnected,
  onUserUpdated,
  onRoomUpdated,
  onLogout,
}: PrivateSpaceProps) {
  const [activeTab, setActiveTab] = useState<ActiveTab>('room');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);

  // Chat state
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatLoading, setChatLoading] = useState(true);
  const [unreadCount, setUnreadCount] = useState(0);
  const [partnerTyping, setPartnerTyping] = useState(false);
  const [chatToast, setChatToast] = useState<{ sender: string; body: string; kind: 'text' | 'goodnight' } | null>(null);

  // Profile & Room edit form state
  const [editName, setEditName] = useState(user.name);
  const [editEmoji, setEditEmoji] = useState(user.avatarEmoji);
  const [editColor, setEditColor] = useState(user.avatarColor);
  const [editBio, setEditBio] = useState(user.bio);
  const [notifyChat, setNotifyChat] = useState(user.notifyChat);
  const [notifySound, setNotifySound] = useState(user.notifySound);
  const [editRoomName, setEditRoomName] = useState(room.name);
  const [editTogetherSince, setEditTogetherSince] = useState(room.togetherSince || '');
  const [watchPrefillTitle, setWatchPrefillTitle] = useState('');
  const [movieInvite, setMovieInvite] = useState<{ title: string; source: 'vlc' | 'movie' } | null>(null);
  const [longDistUrl, setLongDistUrl] = useState<string | null>(null);
  const [lanUrl, setLanUrl] = useState<string | null>(null);
  const [tunnelBusy, setTunnelBusy] = useState(false);
  const [tunnelError, setTunnelError] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [extras, setExtras] = useState<RoomExtras>({
    roomId: room.id,
    specialDates: [],
    favoriteMovies: [],
    movieHistory: [],
    memories: [],
  });
  const [browserPerm, setBrowserPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );

  const selfMember = useMemo(() => room.members.find((m) => m.isSelf), [room.members]);
  const partnerMember = useMemo(() => room.members.find((m) => !m.isSelf), [room.members]);
  const togetherDays = useMemo(() => formatTogetherDays(room.togetherSince), [room.togetherSince]);

  const upcomingDate = useMemo(() => {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    let best: { title: string; daysLeft: number; category: string } | null = null;
    for (const d of extras.specialDates) {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d.eventDate);
      if (!m) continue;
      let target = new Date(d.recurring ? now.getFullYear() : Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      if (d.recurring && target < today) {
        target = new Date(now.getFullYear() + 1, Number(m[2]) - 1, Number(m[3]));
      }
      const daysLeft = Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
      if (daysLeft >= 0 && daysLeft <= 14 && (!best || daysLeft < best.daysLeft)) {
        best = { title: d.title, daysLeft, category: d.category };
      }
    }
    return best;
  }, [extras.specialDates]);

  const voice = useVoiceChat({
    socket,
    userId: user.id,
    roomId: room.id,
    partner: partnerMember,
  });

  const movieStream = useMovieStream({
    socket,
    userId: user.id,
    partner: partnerMember,
    onAutoWatchTriggered: () => {
      setMovieInvite(null);
      setActiveTab('watch');
    },
  });

  // Load initial chat history & room extras for this private room
  const refreshExtras = useCallback(() => {
    api
      .getExtras()
      .then((data) => setExtras(data))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    let active = true;
    setChatLoading(true);
    api
      .getMessages()
      .then((data) => {
        if (!active) return;
        setMessages(data.messages);
        setUnreadCount(data.unreadCount);
      })
      .catch(() => {
        if (!active) return;
        setMessages([]);
      })
      .finally(() => {
        if (active) setChatLoading(false);
      });

    refreshExtras();

    window.togetherDesktop?.getDesktopInfo().then((info) => {
      if (info?.lanUrls?.length) setLanUrl(info.lanUrls[0]);
      if (info?.longDistanceUrl) setLongDistUrl(info.longDistanceUrl);
    }).catch(() => undefined);

    return () => {
      active = false;
    };
  }, [room.id, refreshExtras]);

  // Mark partner messages read whenever user views Chat tab
  const markChatAsRead = useCallback(() => {
    if (socket?.connected) {
      socket.emit('chat:mark_read');
    } else {
      void api.markMessagesRead().catch(() => undefined);
    }
    setUnreadCount(0);
    setChatToast(null);
  }, [socket]);

  useEffect(() => {
    if (activeTab === 'chat' && unreadCount > 0) {
      markChatAsRead();
    }
  }, [activeTab, unreadCount, markChatAsRead]);

  // Real-time chat socket listeners
  useEffect(() => {
    if (!socket) return;

    const handleNewMessage = (payload: { message: ChatMessage }) => {
      const msg = payload?.message;
      if (!msg || msg.roomId !== room.id) return;

      setMessages((prev) => {
        if (prev.some((m) => m.id === msg.id)) return prev;
        return [...prev, msg];
      });

      if (msg.senderId !== user.id) {
        setPartnerTyping(false);
        const viewingChat = activeTab === 'chat' && document.visibilityState === 'visible';
        if (viewingChat) {
          markChatAsRead();
        } else {
          setUnreadCount((c) => c + 1);
          if (user.notifyChat) {
            const senderName = partnerMember?.name || 'Partner';
            setChatToast({ sender: senderName, body: msg.body, kind: msg.kind });
            showBrowserNotification(
              msg.kind === 'goodnight' ? `🌙 Goodnight from ${senderName}` : `New message from ${senderName}`,
              msg.body
            );
          }
        }
        if (user.notifySound) {
          playSoftChime(msg.kind === 'goodnight' ? 'goodnight' : 'message');
        }
      }
    };

    const handleDelivered = (payload: { roomId: string; messageIds: string[]; deliveredAt: string }) => {
      if (payload.roomId !== room.id) return;
      const idSet = new Set(payload.messageIds);
      setMessages((prev) =>
        prev.map((m) => (idSet.has(m.id) ? { ...m, deliveredAt: m.deliveredAt || payload.deliveredAt } : m))
      );
    };

    const handleRead = (payload: { roomId: string; messageIds: string[]; readAt: string }) => {
      if (payload.roomId !== room.id) return;
      const idSet = new Set(payload.messageIds);
      setMessages((prev) =>
        prev.map((m) =>
          idSet.has(m.id)
            ? { ...m, deliveredAt: m.deliveredAt || payload.readAt, readAt: payload.readAt }
            : m
        )
      );
    };

    const handleTyping = (payload: { userId: string; isTyping: boolean }) => {
      if (payload.userId !== user.id) {
        setPartnerTyping(Boolean(payload.isTyping));
      }
    };

    const handleExtrasUpdated = (payload: { roomId: string }) => {
      if (payload.roomId === room.id) {
        refreshExtras();
      }
    };

    const handleMovieInviteState = (payload: { playback: MoviePlaybackState; originUserId: string }) => {
      if (payload.originUserId !== user.id && payload.playback?.title) {
        if (payload.playback.sourceType === 'url' || payload.playback.sourceType === 'watchparty') {
          setMovieInvite(null);
          setActiveTab('watch');
        } else if (activeTab !== 'watch') {
          setMovieInvite({ title: payload.playback.title, source: 'movie' });
        }
      }
    };

    let lastPartnerVlcTitle = '';
    const handlePartnerVlcBanner = (payload: { roomId: string; bridges: Record<string, VlcBridgePeerState> }) => {
      if (payload.roomId !== room.id || !partnerMember) return;
      const pBridge = payload.bridges?.[partnerMember.id];
      if (pBridge?.connected && pBridge.mediaTitle && pBridge.mediaTitle !== lastPartnerVlcTitle) {
        lastPartnerVlcTitle = pBridge.mediaTitle;
        if (activeTab !== 'vlc' && activeTab !== 'watch') {
          setMovieInvite({ title: pBridge.mediaTitle, source: 'vlc' });
        }
      }
    };

    socket.on('chat:message', handleNewMessage);
    socket.on('chat:delivered', handleDelivered);
    socket.on('chat:read', handleRead);
    socket.on('chat:typing', handleTyping);
    socket.on('extras:updated', handleExtrasUpdated);
    socket.on('movie:state', handleMovieInviteState);
    socket.on('vlc:room_state', handlePartnerVlcBanner);

    return () => {
      socket.off('chat:message', handleNewMessage);
      socket.off('chat:delivered', handleDelivered);
      socket.off('chat:read', handleRead);
      socket.off('chat:typing', handleTyping);
      socket.off('extras:updated', handleExtrasUpdated);
      socket.off('movie:state', handleMovieInviteState);
      socket.off('vlc:room_state', handlePartnerVlcBanner);
    };
  }, [socket, room.id, user.id, user.notifyChat, user.notifySound, activeTab, partnerMember, markChatAsRead, refreshExtras]);

  // Auto-hide toast after 5 seconds
  useEffect(() => {
    if (!chatToast) return;
    const t = window.setTimeout(() => setChatToast(null), 5000);
    return () => window.clearTimeout(t);
  }, [chatToast]);

  const handleSendMessage = useCallback(
    async (body: string, kind: 'text' | 'goodnight') => {
      if (socket?.connected) {
        await new Promise<void>((resolve, reject) => {
          socket.emit(
            'chat:send',
            { body, kind },
            (ack?: { ok: boolean; message?: ChatMessage; error?: string }) => {
              if (!ack?.ok || !ack.message) {
                reject(new Error(ack?.error || 'Could not send message.'));
                return;
              }
              const sent = ack.message;
              setMessages((prev) => (prev.some((m) => m.id === sent.id) ? prev : [...prev, sent]));
              resolve();
            }
          );
        });
        return;
      }

      const { message } = await api.sendMessage(body, kind);
      setMessages((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]));
    },
    [socket]
  );

  const handleTypingChange = useCallback(
    (isTyping: boolean) => {
      if (socket?.connected) {
        socket.emit('chat:typing', { isTyping });
      }
    },
    [socket]
  );

  async function copyInvite() {
    if (!room.inviteCode) return;
    await navigator.clipboard.writeText(room.inviteCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  async function handleRevokeInvite() {
    setBusy(true);
    setNotice(null);
    try {
      const { room: updated } = await api.revokeInvite();
      onRoomUpdated(updated);
      setNotice({ type: 'ok', text: 'Invitation code revoked. Old invite links can no longer join.' });
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Failed to revoke invite.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleRegenerateInvite() {
    setBusy(true);
    setNotice(null);
    try {
      const { room: updated } = await api.regenerateInvite();
      onRoomUpdated(updated);
      setNotice({ type: 'ok', text: 'Fresh invitation code generated.' });
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Failed to generate invite.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleLeaveRoom() {
    setBusy(true);
    voice.turnMicOff();
    movieStream.stopHostStream();
    await movieStream.stopRemotePlayback().catch(() => undefined);
    try {
      await api.leaveRoom();
      onRoomUpdated(null);
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Could not disconnect from room.' });
      setBusy(false);
      setConfirmLeave(false);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const [{ user: nextUser }, { room: nextRoom }] = await Promise.all([
        api.updateProfile({
          name: editName,
          avatarEmoji: editEmoji,
          avatarColor: editColor,
          bio: editBio,
          notifyChat,
          notifySound,
        }),
        api.updateRoomSettings({
          name: editRoomName,
          togetherSince: editTogetherSince,
        }),
      ]);
      onUserUpdated(nextUser);
      onRoomUpdated(nextRoom);
      setNotice({ type: 'ok', text: 'Profile and room settings saved.' });
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Could not save settings.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleRequestBrowserNotif() {
    if (!('Notification' in window)) return;
    const perm = await Notification.requestPermission();
    setBrowserPerm(perm);
  }

  const isNativeApp = isCapacitorNative();
  const navItems: { id: ActiveTab; label: string; icon: typeof Home; badge?: string; unread?: number }[] = [
    { id: 'room', label: 'Home', icon: Home },
    { id: 'chat', label: 'Chat', icon: MessageCircleHeart, unread: unreadCount },
    { id: 'watch', label: 'Watch Movie', icon: Film },
    ...(isNativeApp ? [] : [{ id: 'vlc' as const, label: 'VLC Sync', icon: MonitorPlay }]),
    { id: 'journal', label: 'Memories', icon: CalendarHeart },
    { id: 'profile', label: 'Settings', icon: SlidersHorizontal },
  ];

  return (
    <div
      className={
        isNativeApp
          ? 'min-h-screen w-full max-w-full flex flex-col bg-[#07040f] relative overflow-x-hidden pb-24'
          : 'min-h-screen flex flex-col md:flex-row bg-[#07040f] relative overflow-x-hidden pb-20 md:pb-0'
      }
    >

      {/* In-app Chat Notification Toast */}
      {chatToast && (
        <div
          className="fixed top-4 right-4 z-50 max-w-xs w-full glass-panel glow-ring rounded-2xl p-3.5 flex items-start justify-between gap-3 cursor-pointer"
          onClick={() => {
            setActiveTab('chat');
            markChatAsRead();
          }}
        >
          <div className="min-w-0">
            <p className="text-xs font-bold text-pink-200">
              {chatToast.kind === 'goodnight' ? `🌙 Goodnight from ${chatToast.sender}` : chatToast.sender}
            </p>
            <p className="text-xs text-slate-200 truncate mt-0.5">{chatToast.body}</p>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setChatToast(null);
            }}
            className="text-slate-400 hover:text-white p-0.5"
            aria-label="Dismiss notification"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Desktop Sidebar (disabled inside Android phone app) */}
      {!isNativeApp && (
      <aside className="hidden md:flex md:w-64 md:flex-col md:justify-between border-r border-white/10 bg-[#0b0618]/95 p-5 shrink-0 z-10">
        <div>
          <div className="flex items-center gap-3 px-2 mb-8">
            <img
              src="/icon.svg"
              alt="TOGETHER"
              className="h-10 w-10 rounded-xl shadow-md shadow-pink-500/20 shrink-0"
            />
            <div>
              <h1 className="font-extrabold tracking-tight text-white leading-none">TOGETHER</h1>
              <p className="text-[11px] text-pink-200/80 mt-1 font-medium">by Dc prajwal ♥</p>
            </div>
          </div>

          <nav className="space-y-1.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center justify-between px-3.5 py-3 rounded-xl text-sm font-medium transition cursor-pointer ${
                    active
                      ? 'bg-gradient-to-r from-pink-500/20 to-purple-500/20 text-white border border-pink-400/30'
                      : 'text-slate-400 hover:text-white hover:bg-white/5 border border-transparent'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Icon className={`h-4 w-4 ${active ? 'text-pink-300' : ''}`} />
                    {item.label}
                  </span>
                  {item.unread ? (
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-pink-500 text-white">
                      {item.unread}
                    </span>
                  ) : (
                    item.badge && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/5 text-slate-400">
                        {item.badge}
                      </span>
                    )
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-3 pt-4 border-t border-white/10">
          <div className="rounded-xl bg-white/[0.03] border border-white/10 px-3.5 py-2.5 flex items-center justify-between text-xs">
            <span className="flex items-center gap-2 text-slate-300">
              {socketConnected ? (
                <Wifi className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <WifiOff className="h-3.5 w-3.5 text-amber-400" />
              )}
              Live Sync
            </span>
            <span className={socketConnected ? 'text-emerald-300' : 'text-amber-300'}>
              {socketConnected ? 'Connected' : 'Reconnecting'}
            </span>
          </div>

          <button
            type="button"
            onClick={onLogout}
            className="w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-slate-300 hover:text-white transition cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </aside>
      )}

      {/* Main Content */}
      <main
        className={
          isNativeApp
            ? 'flex-1 min-w-0 w-full max-w-full overflow-y-auto overflow-x-hidden p-3.5 mx-auto'
            : 'flex-1 min-w-0 overflow-y-auto overflow-x-hidden p-4 sm:p-6 lg:p-8 max-w-5xl w-full mx-auto'
        }
      >
        {/* Top Room Header */}
        <header className="love-card rounded-3xl p-4 sm:p-5 mb-6 flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-pink-500/20 text-pink-200 border border-pink-400/30">
                <Lock className="h-3 w-3" />
                Private {room.memberCount}/{room.maxMembers}
              </span>
              {partnerMember && (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-rose-500/15 text-pink-100 border border-pink-400/25">
                  <span>{user.name}</span>
                  <Heart className={`h-3 w-3 fill-pink-400 text-pink-400 ${partnerMember.isOnline ? 'heart-beat' : 'opacity-60'}`} />
                  <span>{partnerMember.name}</span>
                </span>
              )}
              {togetherDays !== null && (
                <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-sky-500/15 text-sky-200 border border-sky-400/25">
                  Day {togetherDays} Together
                </span>
              )}
              <span className={`${isNativeApp ? 'inline-flex' : 'md:hidden inline-flex'} items-center gap-1 text-[11px] text-slate-300`}>
                <span className={`h-2 w-2 rounded-full ${socketConnected ? 'bg-emerald-400' : 'bg-amber-400'}`} />
                {socketConnected ? 'Live' : 'Syncing'}
              </span>
            </div>
            <h2 className="text-xl sm:text-2xl font-extrabold text-white mt-1.5 truncate">
              {room.name}
            </h2>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setConfirmLeave(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-400/25 text-xs font-medium text-rose-200 transition cursor-pointer"
            >
              <Unplug className="h-3.5 w-3.5" />
              Disconnect
            </button>
          </div>
        </header>

        {/* Persistent Live Audio-Only Voice Bar */}
        <audio ref={voice.audioRef} autoPlay playsInline className="hidden" />
        <VoiceBar
          partner={partnerMember}
          micOn={voice.micOn}
          muted={voice.muted}
          connectionState={voice.connectionState}
          error={voice.error}
          partnerVoice={voice.partnerVoice}
          localSpeaking={voice.localSpeaking}
          speakerVolume={voice.speakerVolume}
          onTurnMicOn={() => void voice.turnMicOn()}
          onTurnMicOff={voice.turnMicOff}
          onToggleMute={voice.toggleMute}
          onReconnect={() => void voice.reconnectVoice()}
          onVolumeChange={voice.setSpeakerVolume}
        />

        {movieInvite && (
          <div className="mb-5 love-card glow-ring rounded-2xl px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <Heart className="h-5 w-5 fill-pink-400 text-pink-300 heart-beat shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-bold text-pink-100 truncate">
                  {partnerMember?.name || 'Your partner'} opened &ldquo;{movieInvite.title}&rdquo;
                </p>
                <p className="text-[11px] text-slate-300/85">
                  Tap to jump straight in and watch together in sync.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  const goToVlc =
                    !isNativeApp &&
                    movieInvite.source === 'vlc' &&
                    Boolean(window.togetherDesktop?.isDesktopApp);
                  setWatchPrefillTitle(movieInvite.title);
                  setActiveTab(goToVlc ? 'vlc' : 'watch');
                  setMovieInvite(null);
                }}
                className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-pink-500 to-purple-600 text-xs font-semibold text-white cursor-pointer"
              >
                Watch Together Now
              </button>
              <button
                type="button"
                onClick={() => setMovieInvite(null)}
                className="p-1.5 text-slate-400 hover:text-white cursor-pointer"
                aria-label="Dismiss"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {notice && (
          <div
            className={`mb-5 rounded-2xl px-4 py-3 text-sm border ${
              notice.type === 'ok'
                ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-200'
                : 'bg-rose-500/15 border-rose-400/30 text-rose-200'
            }`}
          >
            {notice.text}
          </div>
        )}

        {activeTab === 'room' && (
          <div className="space-y-5">
            {/* Simple 3-Step Guide for Both Partners */}
            <section className="love-card rounded-3xl p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <img src="/icon.svg" alt="TOGETHER" className="h-8 w-8 rounded-xl shrink-0" />
                  <div>
                    <h3 className="text-sm sm:text-base font-extrabold text-white">
                      How to Watch Together (Easy Guide)
                    </h3>
                    <p className="text-[11px] text-pink-200/80">
                      Crafted with love · by Dc prajwal ♥
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveTab('watch')}
                    className="px-4 py-2 rounded-xl bg-gradient-to-r from-pink-500 to-purple-600 text-xs font-semibold text-white cursor-pointer"
                  >
                    Open Watch Movie
                  </button>
                  {!isNativeApp && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('vlc')}
                      className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white cursor-pointer"
                    >
                      Open VLC Sync
                    </button>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs text-slate-200/90">
                <div className="rounded-2xl bg-black/30 border border-white/10 px-3.5 py-2.5">
                  <span className="font-bold text-pink-300">1. Connect Both Phones</span>
                  <p className="text-[11px] text-slate-300/80 mt-0.5">
                    Share your invite code below so both of you appear online here.
                  </p>
                </div>
                <div className="rounded-2xl bg-black/30 border border-white/10 px-3.5 py-2.5">
                  <span className="font-bold text-purple-300">2. Tap Watch Movie</span>
                  <p className="text-[11px] text-slate-300/80 mt-0.5">
                    Pick a movie on YOUR phone or paste a link — it automatically plays live on your partner&apos;s phone too!
                  </p>
                </div>
                <div className="rounded-2xl bg-black/30 border border-white/10 px-3.5 py-2.5">
                  <span className="font-bold text-sky-300">3. Talk &amp; Chat Inside</span>
                  <p className="text-[11px] text-slate-300/80 mt-0.5">
                    Tap the screen while watching to toggle Mic and open the floating Chat pop-up anytime.
                  </p>
                </div>
              </div>
            </section>

            {/* Couple Profiles */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <MemberCard member={selfMember} fallbackLabel="Your Profile" />
              <MemberCard member={partnerMember} fallbackLabel="Waiting for Partner" />
            </div>

              {/* Invitation Security Panel */}
              <section className="glass-panel rounded-3xl p-5 sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      {room.memberCount >= 2 ? (
                        <ShieldCheck className="h-5 w-5 text-emerald-300" />
                      ) : (
                        <KeyRound className="h-5 w-5 text-sky-300" />
                      )}
                      <h3 className="text-lg font-bold text-white">
                        {room.memberCount >= 2 ? 'Private Room Secured (2/2)' : 'Private Invitation Code'}
                      </h3>
                    </div>
                    <p className="text-xs text-slate-300/75 mt-1 max-w-xl">
                      {room.memberCount >= 2
                        ? 'Both authorized members are connected. No additional person can join unless someone disconnects.'
                        : 'Share this code privately with your partner. You can revoke it anytime to block old invites.'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {room.hasActiveInvite && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleRevokeInvite}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-xs font-medium text-rose-200 transition cursor-pointer disabled:opacity-50"
                      >
                        <ShieldAlert className="h-3.5 w-3.5" />
                        Revoke Invite
                      </button>
                    )}
                    {room.memberCount < room.maxMembers && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleRegenerateInvite}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-xs font-medium text-sky-200 transition cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        New Code
                      </button>
                    )}
                  </div>
                </div>

                {room.hasActiveInvite && room.inviteCode ? (
                  <div className="mt-4 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 rounded-2xl bg-black/40 border border-white/10 p-4">
                    <div>
                      <span className="text-[11px] uppercase tracking-widest text-slate-400 block">
                        Active Invitation Code
                      </span>
                      <span className="text-lg sm:text-xl font-mono font-bold tracking-widest text-pink-200">
                        {room.inviteCode}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={copyInvite}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white transition cursor-pointer"
                    >
                      {copied ? <Check className="h-4 w-4 text-emerald-300" /> : <Copy className="h-4 w-4" />}
                      {copied ? 'Copied!' : 'Copy Code'}
                    </button>
                  </div>
                ) : (
                  <div className="mt-4 rounded-2xl bg-white/[0.03] border border-white/10 p-4 text-xs text-slate-400">
                    {room.inviteRevokedAt
                      ? `Invitation revoked on ${formatLastSeen(room.inviteRevokedAt)}.`
                      : 'No active invitation code.'}
                  </div>
                )}
              </section>

              {/* In-App Long-Distance Link Card (Desktop App) */}
              {window.togetherDesktop?.isDesktopApp && (
                <section className="love-card rounded-3xl p-5 sm:p-6 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="h-10 w-10 rounded-2xl bg-pink-500/20 border border-pink-400/35 flex items-center justify-center shrink-0">
                        <Globe className="h-5 w-5 text-pink-200" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-white">Long-Distance Connection</h3>
                        <p className="text-xs text-slate-300/80">
                          {longDistUrl
                            ? 'Share this link with your girlfriend so she can join from anywhere!'
                            : 'Create a secure internet link right inside the app—no terminal needed.'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {longDistUrl ? (
                        <button
                          type="button"
                          onClick={async () => {
                            await window.togetherDesktop?.stopLongDistanceTunnel();
                            setLongDistUrl(null);
                          }}
                          className="px-3.5 py-2 rounded-xl bg-rose-500/20 border border-rose-400/30 text-xs font-semibold text-rose-200 cursor-pointer"
                        >
                          Stop Link
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={tunnelBusy}
                          onClick={async () => {
                            setTunnelBusy(true);
                            setTunnelError(null);
                            const res = await window.togetherDesktop?.startLongDistanceTunnel();
                            setTunnelBusy(false);
                            if (res?.ok && res.url) {
                              setLongDistUrl(res.url);
                            } else {
                              setTunnelError(res?.error || 'Could not start long-distance link.');
                            }
                          }}
                          className="px-4 py-2 rounded-xl bg-gradient-to-r from-pink-500 to-purple-600 text-xs font-semibold text-white hover:brightness-110 cursor-pointer disabled:opacity-60"
                        >
                          {tunnelBusy ? 'Creating Link...' : 'Go Live (Long-Distance)'}
                        </button>
                      )}
                    </div>
                  </div>

                  {longDistUrl && (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-2xl bg-black/40 border border-pink-400/25 px-4 py-3">
                      <code className="text-xs text-sky-200 font-mono truncate">{longDistUrl}</code>
                      <button
                        type="button"
                        onClick={async () => {
                          await navigator.clipboard.writeText(longDistUrl);
                          setCopiedLink(true);
                          setTimeout(() => setCopiedLink(false), 1800);
                        }}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 text-xs font-semibold text-white cursor-pointer shrink-0"
                      >
                        {copiedLink ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
                        {copiedLink ? 'Copied!' : 'Copy Link'}
                      </button>
                    </div>
                  )}

                  {!longDistUrl && lanUrl && (
                    <p className="text-[11px] text-slate-400">
                      Same Wi-Fi URL: <code className="text-sky-200 font-mono">{lanUrl}</code>
                    </p>
                  )}

                  {tunnelError && (
                    <div className="rounded-xl bg-amber-500/15 border border-amber-400/30 px-3.5 py-2 text-xs text-amber-100">
                      {tunnelError}
                    </div>
                  )}
                </section>
              )}

              {/* Quick Action Cards */}
              <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="glass-panel rounded-3xl p-5 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    <div className="h-11 w-11 rounded-2xl bg-gradient-to-br from-pink-500/20 to-purple-500/20 border border-pink-400/25 flex items-center justify-center shrink-0">
                      <Film className="h-5 w-5 text-pink-300" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-white">Watch Together</h3>
                      <p className="text-xs text-slate-300/75 mt-0.5">
                        Synced video player &amp; DRM-safe Watch-Party clock.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('watch')}
                    className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-pink-500 to-purple-600 text-xs font-semibold text-white hover:brightness-110 transition cursor-pointer shrink-0"
                  >
                    Open Cinema
                  </button>
                </div>

                <div className="glass-panel rounded-3xl p-5 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    <div className="h-11 w-11 rounded-2xl bg-gradient-to-br from-sky-500/20 to-purple-500/20 border border-sky-400/25 flex items-center justify-center shrink-0">
                      <CalendarHeart className="h-5 w-5 text-sky-300" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-white">
                        {upcomingDate
                          ? `${upcomingDate.title} (${upcomingDate.daysLeft === 0 ? 'Today!' : `in ${upcomingDate.daysLeft}d`})`
                          : 'Dates & Memories'}
                      </h3>
                      <p className="text-xs text-slate-300/75 mt-0.5">
                        {extras.specialDates.length} dates · {extras.favoriteMovies.length} favorites · {extras.memories.length} memories
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        void handleSendMessage('Goodnight my love 🌙✨ Sleep well!', 'goodnight').then(() => {
                          setNotice({ type: 'ok', text: 'Starry Goodnight note sent!' });
                        });
                      }}
                      className="p-2.5 rounded-xl bg-purple-500/15 hover:bg-purple-500/25 border border-purple-400/30 text-pink-200 transition cursor-pointer"
                      title="Send quick Goodnight note"
                    >
                      <MoonStar className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('journal')}
                      className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-xs font-semibold text-white transition cursor-pointer"
                    >
                      Open
                    </button>
                  </div>
                </div>
              </section>
            </div>
          )}

          {activeTab === 'chat' && (
            <ChatPanel
              key="chat"
              user={user}
              partner={partnerMember}
              messages={messages}
              loading={chatLoading}
              partnerTyping={partnerTyping}
              onSendMessage={handleSendMessage}
              onTypingChange={handleTypingChange}
            />
          )}

          {activeTab === 'watch' && (
            <WatchRoomPanel
              key="watch"
              user={user}
              roomId={room.id}
              partner={partnerMember}
              socket={socket}
              initialTitle={watchPrefillTitle}
              messages={messages}
              chatLoading={chatLoading}
              partnerTyping={partnerTyping}
              unreadCount={unreadCount}
              micOn={voice.micOn}
              muted={voice.muted}
              partnerSpeaking={Boolean(voice.partnerVoice.micOn && !voice.partnerVoice.muted)}
              onTurnMicOn={() => void voice.turnMicOn()}
              onTurnMicOff={voice.turnMicOff}
              onToggleMute={voice.toggleMute}
              hostStream={movieStream.hostStream}
              remoteStream={movieStream.remoteStream}
              streamStatus={movieStream.streamStatus}
              onStartHostStream={movieStream.startHostStream}
              onStopHostStream={movieStream.stopHostStream}
              onStopRemoteStream={movieStream.stopRemotePlayback}
              onSendMessage={handleSendMessage}
              onTypingChange={handleTypingChange}
              onMarkChatRead={markChatAsRead}
              onOpenPhoneVideo={() => setActiveTab('vlc')}
              onSavedToHistory={refreshExtras}
            />
          )}

          {activeTab === 'journal' && (
            <JournalPanel
              key="journal"
              room={room}
              extras={extras}
              onExtrasUpdated={setExtras}
              onPickFavoriteToWatch={(title) => {
                setWatchPrefillTitle(title);
                setActiveTab('watch');
              }}
              onGoToSettings={() => setActiveTab('profile')}
            />
          )}

          {activeTab === 'vlc' && (
            <VlcSyncPanel
              key="vlc"
              user={user}
              roomId={room.id}
              partner={partnerMember}
              socket={socket}
              messages={messages}
              unreadCount={unreadCount}
              micOn={voice.micOn}
              muted={voice.muted}
              partnerSpeaking={Boolean(voice.partnerVoice.micOn && !voice.partnerVoice.muted)}
              onTurnMicOn={() => void voice.turnMicOn()}
              onTurnMicOff={voice.turnMicOff}
              onToggleMute={voice.toggleMute}
              onSendMessage={handleSendMessage}
              onMarkChatRead={markChatAsRead}
              onOpenMovieRoom={() => setActiveTab('watch')}
            />
          )}

          {activeTab === 'profile' && (
            <form
              key="profile"
              onSubmit={handleSaveSettings}
              className="glass-panel rounded-3xl p-6 sm:p-7 space-y-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-lg font-bold text-white">Personal Profile &amp; Room Settings</h3>
                  <p className="text-xs text-slate-400 mt-1">
                    Updates sync immediately with your partner inside this private room.
                  </p>
                </div>
                <span className="text-[11px] font-semibold px-3 py-1 rounded-full bg-pink-500/15 border border-pink-400/25 text-pink-200">
                  TOGETHER · by Dc prajwal ♥
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Display Name
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={40}
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full rounded-xl bg-white/5 border border-white/10 px-4 py-2.5 text-sm text-white focus:outline-none focus:border-pink-400/70"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Mood / Status Bio
                  </label>
                  <input
                    type="text"
                    maxLength={140}
                    value={editBio}
                    onChange={(e) => setEditBio(e.target.value)}
                    placeholder="e.g. Ready for movie night"
                    className="w-full rounded-xl bg-white/5 border border-white/10 px-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-pink-400/70"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Avatar Icon
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {EMOJI_OPTIONS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => setEditEmoji(emoji)}
                        className={`h-9 w-9 rounded-xl text-lg flex items-center justify-center transition cursor-pointer ${
                          editEmoji === emoji
                            ? 'bg-pink-500/25 ring-1 ring-pink-400'
                            : 'bg-white/5 hover:bg-white/10'
                        }`}
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Aura Color
                  </label>
                  <div className="flex flex-wrap gap-2.5 pt-1">
                    {COLOR_OPTIONS.map((color) => (
                      <button
                        key={color}
                        type="button"
                        onClick={() => setEditColor(color)}
                        style={{ backgroundColor: color }}
                        className={`h-8 w-8 rounded-full transition cursor-pointer ${
                          editColor === color
                            ? 'ring-2 ring-white ring-offset-2 ring-offset-[#120a24]'
                            : 'opacity-75 hover:opacity-100'
                        }`}
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-white/10 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Private Room Name
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={50}
                    value={editRoomName}
                    onChange={(e) => setEditRoomName(e.target.value)}
                    className="w-full rounded-xl bg-white/5 border border-white/10 px-4 py-2.5 text-sm text-white focus:outline-none focus:border-sky-400/70"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Together Since
                  </label>
                  <input
                    type="date"
                    value={editTogetherSince}
                    onChange={(e) => setEditTogetherSince(e.target.value)}
                    className="w-full rounded-xl bg-white/5 border border-white/10 px-4 py-2.5 text-sm text-white focus:outline-none focus:border-sky-400/70"
                  />
                </div>
              </div>

              <div className="pt-4 border-t border-white/10 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
                    <Bell className="h-3.5 w-3.5 text-sky-300" />
                    Notification Preferences
                  </div>
                  {browserPerm === 'default' && (
                    <button
                      type="button"
                      onClick={handleRequestBrowserNotif}
                      className="text-xs px-3 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-sky-200 cursor-pointer"
                    >
                      Enable Browser Popups
                    </button>
                  )}
                </div>
                <label className="flex items-center justify-between rounded-xl bg-white/[0.03] border border-white/10 px-4 py-3 cursor-pointer">
                  <span className="text-sm text-slate-200">Chat &amp; Goodnight message alerts</span>
                  <input
                    type="checkbox"
                    checked={notifyChat}
                    onChange={(e) => setNotifyChat(e.target.checked)}
                    className="h-4 w-4 accent-pink-500"
                  />
                </label>
                <label className="flex items-center justify-between rounded-xl bg-white/[0.03] border border-white/10 px-4 py-3 cursor-pointer">
                  <span className="text-sm text-slate-200">Soft chime sounds</span>
                  <input
                    type="checkbox"
                    checked={notifySound}
                    onChange={(e) => setNotifySound(e.target.checked)}
                    className="h-4 w-4 accent-pink-500"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <button
                  type="button"
                  onClick={onLogout}
                  className={`${isNativeApp ? 'inline-flex' : 'md:hidden inline-flex'} items-center gap-2 px-4 py-2.5 rounded-xl bg-white/5 border border-white/10 text-xs font-medium text-slate-300`}
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign Out
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="ml-auto px-6 py-3 rounded-xl font-semibold text-sm text-white bg-gradient-to-r from-pink-500 to-sky-500 hover:brightness-110 transition cursor-pointer disabled:opacity-60"
                >
                  {busy ? 'Saving...' : 'Save Preferences'}
                </button>
              </div>
            </form>
          )}
      </main>

      {/* Mobile Bottom Nav */}
      <nav
        className={`${
          isNativeApp ? 'flex' : 'md:hidden flex'
        } fixed bottom-0 inset-x-0 bg-[#0b0618]/98 border-t border-white/10 px-1.5 py-2 items-center justify-around z-20`}
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`relative flex flex-col items-center gap-1 px-2 py-1.5 rounded-xl text-[10px] font-medium transition ${
                active ? 'text-pink-300' : 'text-slate-400'
              }`}
            >
              <Icon className="h-5 w-5" />
              {item.unread ? (
                <span className="absolute top-0.5 right-1 min-w-[16px] h-4 px-1 rounded-full bg-pink-500 text-[10px] font-bold text-white flex items-center justify-center">
                  {item.unread}
                </span>
              ) : null}
              <span className="truncate max-w-[62px]">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Confirm Disconnect Modal */}
      {confirmLeave && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center p-4 z-50">
          <div className="glass-panel rounded-3xl p-6 max-w-sm w-full space-y-4">
            <h3 className="text-lg font-bold text-white">Disconnect from {room.name}?</h3>
            <p className="text-xs text-slate-300/80 leading-relaxed">
              You will leave this private room immediately. If you are the last member, the room
              will close cleanly. You can create or join a room anytime.
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setConfirmLeave(false)}
                className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-medium text-slate-200 cursor-pointer"
              >
                Stay Connected
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleLeaveRoom}
                className="px-4 py-2 rounded-xl bg-rose-500 hover:bg-rose-600 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
              >
                {busy ? 'Leaving...' : 'Yes, Disconnect'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
