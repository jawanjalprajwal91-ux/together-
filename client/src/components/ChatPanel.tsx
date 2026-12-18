import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Check, CheckCheck, MoonStar, Send, Smile, Sparkles } from 'lucide-react';
import type { ChatMessage, RoomMember, User } from '../types';

const QUICK_EMOJIS = [
  '❤️', '💜', '🌙', '✨', '🍿', '🎬', '🥰', '😂',
  '🥹', '🫂', '😘', '🫶', '🔥', '🎉', '🎧', '☕',
];

const GOODNIGHT_PRESETS = [
  'Goodnight my love 🌙✨ Sleep peacefully, talk tomorrow!',
  'Even miles apart, wishing you the sweetest dreams 💜🌙',
  'Goodnight! Same moon, same sky, always together ✨',
];

interface ChatPanelProps {
  user: User;
  partner?: RoomMember;
  messages: ChatMessage[];
  loading: boolean;
  partnerTyping: boolean;
  onSendMessage: (body: string, kind: 'text' | 'goodnight') => Promise<void>;
  onTypingChange: (isTyping: boolean) => void;
}

function formatMessageTime(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatDayHeading(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);

  if (date.toDateString() === today.toDateString()) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}

export function ChatPanel({
  user,
  partner,
  messages,
  loading,
  partnerTyping,
  onSendMessage,
  onTypingChange,
}: ChatPanelProps) {
  const [draft, setDraft] = useState('');
  const [showEmojis, setShowEmojis] = useState(false);
  const [showGoodnightMenu, setShowGoodnightMenu] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, partnerTyping]);

  useEffect(() => {
    return () => {
      if (typingTimeoutRef.current) {
        window.clearTimeout(typingTimeoutRef.current);
      }
      onTypingChange(false);
    };
  }, [onTypingChange]);

  const groupedItems = useMemo(() => {
    const items: Array<{ type: 'day'; key: string; label: string } | { type: 'msg'; key: string; msg: ChatMessage }> = [];
    let lastDay = '';
    for (const msg of messages) {
      const day = formatDayHeading(msg.createdAt);
      if (day && day !== lastDay) {
        items.push({ type: 'day', key: `day-${msg.id}`, label: day });
        lastDay = day;
      }
      items.push({ type: 'msg', key: msg.id, msg });
    }
    return items;
  }, [messages]);

  function handleDraftChange(val: string) {
    setDraft(val);
    onTypingChange(val.trim().length > 0);
    if (typingTimeoutRef.current) {
      window.clearTimeout(typingTimeoutRef.current);
    }
    typingTimeoutRef.current = window.setTimeout(() => {
      onTypingChange(false);
    }, 1800);
  }

  async function submitText(text: string, kind: 'text' | 'goodnight') {
    const clean = text.trim();
    if (!clean || sending) return;
    setError(null);
    setSending(true);
    try {
      await onSendMessage(clean, kind);
      if (kind === 'text') {
        setDraft('');
      }
      setShowEmojis(false);
      setShowGoodnightMenu(false);
      onTypingChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send message.');
    } finally {
      setSending(false);
    }
  }

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    void submitText(draft, 'text');
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      className="glass-panel rounded-3xl flex flex-col h-[calc(100vh-14.5rem)] min-h-[430px] max-h-[720px] overflow-hidden"
    >
      {/* Chat Header */}
      <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between gap-3 bg-white/[0.02]">
        <div className="flex items-center gap-3 min-w-0">
          <div className="relative shrink-0">
            <div
              className="h-9 w-9 rounded-xl flex items-center justify-center text-lg"
              style={{
                backgroundColor: `${partner?.avatarColor || '#38bdf8'}26`,
                border: `1px solid ${partner?.avatarColor || '#38bdf8'}66`,
              }}
            >
              {partner?.avatarEmoji || '💌'}
            </div>
            {partner && (
              <span
                className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#120a24] ${
                  partner.isOnline ? 'bg-emerald-400' : 'bg-slate-500'
                }`}
              />
            )}
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-white truncate">
              {partner ? partner.name : 'Private Room Chat'}
            </h3>
            <p className="text-[11px] text-slate-400 truncate">
              {partnerTyping
                ? 'Typing...'
                : partner
                  ? partner.isOnline
                    ? 'Online · Private encrypted chat'
                    : 'Offline · Messages wait safely here'
                  : 'Messages you leave here will greet your partner when they join'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setShowGoodnightMenu((prev) => !prev);
            setShowEmojis(false);
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple-500/20 hover:bg-purple-500/30 border border-purple-400/30 text-xs font-medium text-purple-200 transition cursor-pointer shrink-0"
        >
          <MoonStar className="h-3.5 w-3.5 text-pink-300" />
          Goodnight
        </button>
      </div>

      {/* Goodnight Quick Picker */}
      {showGoodnightMenu && (
        <div className="px-4 py-3 bg-gradient-to-r from-purple-950/90 to-pink-950/60 border-b border-pink-400/20 space-y-2">
          <div className="flex items-center justify-between text-xs text-pink-200 font-medium">
            <span className="flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5" />
              Send a starry Goodnight message
            </span>
            <button
              type="button"
              onClick={() => setShowGoodnightMenu(false)}
              className="text-slate-400 hover:text-white cursor-pointer"
            >
              Close
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {GOODNIGHT_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={sending}
                onClick={() => void submitText(preset, 'goodnight')}
                className="text-left text-xs px-3 py-2 rounded-xl bg-white/10 hover:bg-pink-500/25 border border-white/10 text-slate-100 transition cursor-pointer"
              >
                {preset}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Message Stream */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-3">
        {loading ? (
          <div className="h-full flex items-center justify-center text-xs text-slate-400">
            Loading private messages...
          </div>
        ) : messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4">
            <div className="h-12 w-12 rounded-2xl bg-pink-500/15 border border-pink-400/25 flex items-center justify-center text-2xl mb-3">
              🌙
            </div>
            <p className="text-sm font-semibold text-white">Your Private Chat</p>
            <p className="text-xs text-slate-400 max-w-xs mt-1">
              Say hello, drop an emoji, or send a Goodnight note. Only the two of you can read this
              thread.
            </p>
          </div>
        ) : (
          groupedItems.map((item) => {
            if (item.type === 'day') {
              return (
                <div key={item.key} className="flex justify-center py-1">
                  <span className="text-[10px] font-semibold uppercase tracking-widest px-3 py-1 rounded-full bg-white/5 text-slate-400 border border-white/10">
                    {item.label}
                  </span>
                </div>
              );
            }

            const msg = item.msg;
            const isSelf = msg.senderId === user.id;
            const isGoodnight = msg.kind === 'goodnight';

            return (
              <div
                key={item.key}
                className={`flex flex-col ${isSelf ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[85%] sm:max-w-[72%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed break-words ${
                    isGoodnight
                      ? 'bg-gradient-to-br from-indigo-900/90 via-purple-900/90 to-pink-900/80 border border-pink-400/40 text-pink-50 shadow-lg shadow-pink-500/15'
                      : isSelf
                        ? 'bg-gradient-to-br from-pink-500/90 to-purple-600/90 text-white shadow-md shadow-pink-500/15 rounded-br-md'
                        : 'bg-white/[0.07] border border-white/10 text-slate-100 rounded-bl-md'
                  }`}
                >
                  {isGoodnight && (
                    <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-widest font-semibold text-pink-200 mb-1">
                      <MoonStar className="h-3 w-3" />
                      Goodnight Note
                    </div>
                  )}
                  <p className="whitespace-pre-wrap">{msg.body}</p>
                  <div
                    className={`mt-1 flex items-center justify-end gap-1.5 text-[10px] ${
                      isSelf ? 'text-pink-100/80' : 'text-slate-400'
                    }`}
                  >
                    <span>{formatMessageTime(msg.createdAt)}</span>
                    {isSelf && (
                      <span
                        title={
                          msg.readAt
                            ? 'Read'
                            : msg.deliveredAt
                              ? 'Delivered'
                              : 'Sent'
                        }
                        className="inline-flex items-center"
                      >
                        {msg.readAt ? (
                          <CheckCheck className="h-3.5 w-3.5 text-sky-300" />
                        ) : msg.deliveredAt ? (
                          <CheckCheck className="h-3.5 w-3.5 text-white/75" />
                        ) : (
                          <Check className="h-3.5 w-3.5 text-white/65" />
                        )}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}

        {partnerTyping && (
          <div className="flex items-start">
            <div className="rounded-2xl rounded-bl-md bg-white/[0.06] border border-white/10 px-3.5 py-2 text-xs text-slate-300 flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-pink-400 animate-bounce" />
              <span className="h-1.5 w-1.5 rounded-full bg-purple-400 animate-bounce [animation-delay:0.15s]" />
              <span className="h-1.5 w-1.5 rounded-full bg-sky-400 animate-bounce [animation-delay:0.3s]" />
            </div>
          </div>
        )}
        <div ref={listEndRef} />
      </div>

      {/* Error banner */}
      {error && (
        <div className="px-4 py-2 bg-rose-500/15 border-t border-rose-400/25 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Emoji Popover */}
      {showEmojis && (
        <div className="px-4 py-2.5 border-t border-white/10 bg-[#110822] flex flex-wrap gap-1.5">
          {QUICK_EMOJIS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => handleDraftChange(`${draft}${emoji}`)}
              className="h-8 w-8 rounded-lg hover:bg-white/10 text-lg flex items-center justify-center transition cursor-pointer"
            >
              {emoji}
            </button>
          ))}
        </div>
      )}

      {/* Composer */}
      <form
        onSubmit={handleFormSubmit}
        className="p-3 sm:p-4 border-t border-white/10 bg-black/25 flex items-center gap-2"
      >
        <button
          type="button"
          onClick={() => {
            setShowEmojis((prev) => !prev);
            setShowGoodnightMenu(false);
          }}
          className={`h-10 w-10 rounded-xl flex items-center justify-center transition cursor-pointer shrink-0 ${
            showEmojis
              ? 'bg-pink-500/25 text-pink-200 border border-pink-400/40'
              : 'bg-white/5 hover:bg-white/10 text-slate-300 border border-white/10'
          }`}
          aria-label="Toggle emoji picker"
        >
          <Smile className="h-5 w-5" />
        </button>

        <input
          type="text"
          value={draft}
          onChange={(e) => handleDraftChange(e.target.value)}
          placeholder="Write something sweet..."
          maxLength={2000}
          className="flex-1 min-w-0 rounded-xl bg-white/5 border border-white/10 px-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-pink-400/70 focus:ring-2 focus:ring-pink-500/20"
        />

        <button
          type="submit"
          disabled={!draft.trim() || sending}
          className="h-10 px-4 rounded-xl bg-gradient-to-r from-pink-500 to-purple-600 hover:brightness-110 disabled:opacity-45 text-white font-semibold text-xs inline-flex items-center gap-1.5 transition cursor-pointer shrink-0"
        >
          <Send className="h-4 w-4" />
          <span className="hidden sm:inline">Send</span>
        </button>
      </form>
    </motion.div>
  );
}
