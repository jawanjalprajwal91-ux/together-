import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  CalendarHeart,
  CheckCircle2,
  Circle,
  Film,
  Heart,
  History,
  Play,
  Plus,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react';
import { api } from '../api';
import type { PrivateRoom, RoomExtras } from '../types';

const MEMORY_MOODS = ['💜', '🌙', '🍿', '🥰', '✨', '🎉', '☕', '🌸'];

interface JournalPanelProps {
  room: PrivateRoom;
  extras: RoomExtras;
  onExtrasUpdated: (next: RoomExtras) => void;
  onPickFavoriteToWatch: (title: string) => void;
  onGoToSettings: () => void;
}

function daysUntilDate(isoDate: string, recurring: boolean): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let target = new Date(recurring ? now.getFullYear() : year, month, day);
  if (recurring && target < today) {
    target = new Date(now.getFullYear() + 1, month, day);
  }
  return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

function getTogetherStats(togetherSince: string | null) {
  if (!togetherSince) return null;
  const start = new Date(`${togetherSince}T00:00:00`);
  if (Number.isNaN(start.getTime())) return null;
  const now = new Date();
  const diffDays = Math.max(1, Math.floor((now.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1);
  const weeks = Math.floor(diffDays / 7);
  const approxMonths = Math.floor(diffDays / 30.4375);
  const nextAnniversary = daysUntilDate(togetherSince, true);
  return { diffDays, weeks, approxMonths, nextAnniversary };
}

export function JournalPanel({
  room,
  extras,
  onExtrasUpdated,
  onPickFavoriteToWatch,
  onGoToSettings,
}: JournalPanelProps) {
  const [section, setSection] = useState<'dates' | 'favorites' | 'history' | 'memories'>('dates');
  const [busy, setBusy] = useState(false);

  // Special Date form
  const [dateTitle, setDateTitle] = useState('');
  const [eventDate, setEventDate] = useState('');
  const [dateCategory, setDateCategory] = useState('Anniversary');
  const [recurring, setRecurring] = useState(true);

  // Favorite Movie form
  const [favTitle, setFavTitle] = useState('');
  const [favGenre, setFavGenre] = useState('');
  const [favNote, setFavNote] = useState('');

  // Movie History form
  const [histTitle, setHistTitle] = useState('');
  const [histRating, setHistRating] = useState<number>(5);
  const [histNote, setHistNote] = useState('');

  // Memory form
  const [memTitle, setMemTitle] = useState('');
  const [memDate, setMemDate] = useState(new Date().toISOString().slice(0, 10));
  const [memMood, setMemMood] = useState('💜');
  const [memStory, setMemStory] = useState('');

  const togetherStats = useMemo(() => getTogetherStats(room.togetherSince), [room.togetherSince]);

  async function handleAddDate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const next = await api.addSpecialDate({
        title: dateTitle,
        eventDate,
        category: dateCategory,
        recurring,
      });
      onExtrasUpdated(next);
      setDateTitle('');
      setEventDate('');
    } finally {
      setBusy(false);
    }
  }

  async function handleAddFavorite(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const next = await api.addFavoriteMovie({ title: favTitle, genre: favGenre, note: favNote });
      onExtrasUpdated(next);
      setFavTitle('');
      setFavGenre('');
      setFavNote('');
    } finally {
      setBusy(false);
    }
  }

  async function handleAddHistory(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const next = await api.addMovieHistory({
        title: histTitle,
        sourceType: 'url',
        durationSec: 0,
        rating: histRating,
        note: histNote,
      });
      onExtrasUpdated(next);
      setHistTitle('');
      setHistNote('');
    } finally {
      setBusy(false);
    }
  }

  async function handleAddMemory(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const next = await api.addMemory({
        title: memTitle,
        memoryDate: memDate,
        moodEmoji: memMood,
        story: memStory,
      });
      onExtrasUpdated(next);
      setMemTitle('');
      setMemStory('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      className="space-y-6"
    >
      {/* Together Counter Hero */}
      <section className="glass-panel rounded-3xl p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4 relative overflow-hidden">
        <div className="flex items-center gap-4">
          <div className="h-14 w-14 rounded-2xl bg-gradient-to-br from-pink-500/25 to-purple-600/25 border border-pink-400/35 flex items-center justify-center shrink-0">
            <Heart className="h-7 w-7 text-pink-300" />
          </div>
          {togetherStats ? (
            <div>
              <p className="text-xs uppercase tracking-widest text-pink-300 font-semibold">
                Together Counter
              </p>
              <h3 className="text-2xl sm:text-3xl font-extrabold text-white mt-0.5">
                {togetherStats.diffDays} Days Together
              </h3>
              <p className="text-xs text-slate-300/80 mt-0.5">
                {togetherStats.approxMonths} months · {togetherStats.weeks} weeks
                {togetherStats.nextAnniversary !== null &&
                  ` · Next anniversary in ${togetherStats.nextAnniversary} days`}
              </p>
            </div>
          ) : (
            <div>
              <p className="text-xs uppercase tracking-widest text-pink-300 font-semibold">
                Together Counter
              </p>
              <h3 className="text-lg font-bold text-white mt-0.5">Set your special start date</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Add your &ldquo;Together Since&rdquo; date in Settings to track your days &amp; anniversaries.
              </p>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onGoToSettings}
          className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-slate-200 cursor-pointer"
        >
          {togetherStats ? 'Edit Date' : 'Set Date'}
        </button>
      </section>

      {/* Section Switcher */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'dates' as const, label: `Special Dates (${extras.specialDates.length})`, icon: CalendarHeart },
          { id: 'favorites' as const, label: `Favorites (${extras.favoriteMovies.length})`, icon: Film },
          { id: 'history' as const, label: `Movie History (${extras.movieHistory.length})`, icon: History },
          { id: 'memories' as const, label: `Memories (${extras.memories.length})`, icon: Sparkles },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id)}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs font-semibold border transition cursor-pointer ${
                active
                  ? 'bg-gradient-to-r from-pink-500/25 to-purple-500/25 border-pink-400/40 text-white'
                  : 'bg-white/[0.03] border-white/10 text-slate-400 hover:text-white'
              }`}
            >
              <Icon className={`h-4 w-4 ${active ? 'text-pink-300' : ''}`} />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Special Dates */}
      {section === 'dates' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form onSubmit={handleAddDate} className="lg:col-span-5 glass-panel rounded-3xl p-5 space-y-3.5 h-fit">
            <h4 className="text-sm font-bold text-white flex items-center gap-2">
              <Plus className="h-4 w-4 text-pink-300" />
              Add Special Date Reminder
            </h4>
            <input
              type="text"
              required
              value={dateTitle}
              onChange={(e) => setDateTitle(e.target.value)}
              placeholder="e.g. First Movie Night, Birthday"
              className="w-full rounded-xl bg-white/5 border border-white/10 px-3.5 py-2.5 text-xs text-white"
            />
            <div className="grid grid-cols-2 gap-2.5">
              <input
                type="date"
                required
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
                className="rounded-xl bg-white/5 border border-white/10 px-3 py-2.5 text-xs text-white"
              />
              <select
                value={dateCategory}
                onChange={(e) => setDateCategory(e.target.value)}
                className="rounded-xl bg-[#160e2c] border border-white/10 px-3 py-2.5 text-xs text-white"
              >
                <option value="Anniversary">Anniversary</option>
                <option value="Birthday">Birthday</option>
                <option value="Movie Night">Movie Night</option>
                <option value="Milestone">Milestone</option>
              </select>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={recurring}
                onChange={(e) => setRecurring(e.target.checked)}
                className="accent-pink-500"
              />
              Repeat reminder every year
            </label>
            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-pink-500 to-purple-600 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
            >
              Save Reminder
            </button>
          </form>

          <div className="lg:col-span-7 space-y-3">
            {extras.specialDates.length === 0 ? (
              <div className="glass-panel rounded-3xl p-8 text-center text-xs text-slate-400">
                No special dates saved yet. Add your first anniversary or milestone!
              </div>
            ) : (
              extras.specialDates.map((d) => {
                const left = daysUntilDate(d.eventDate, d.recurring);
                return (
                  <div
                    key={d.id}
                    className="glass-panel rounded-2xl p-4 flex items-center justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-white">{d.title}</span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-200 border border-purple-400/25">
                          {d.category}
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 mt-1">
                        {d.eventDate} {d.recurring ? '· Yearly' : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      {left !== null && (
                        <span className="text-xs font-semibold px-3 py-1 rounded-full bg-pink-500/15 text-pink-200 border border-pink-400/25">
                          {left === 0 ? 'Today!' : left > 0 ? `In ${left}d` : `${Math.abs(left)}d ago`}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={async () => onExtrasUpdated(await api.deleteSpecialDate(d.id))}
                        className="text-slate-400 hover:text-rose-300 p-1 cursor-pointer"
                        aria-label="Delete reminder"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Favourite Movies */}
      {section === 'favorites' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form onSubmit={handleAddFavorite} className="lg:col-span-5 glass-panel rounded-3xl p-5 space-y-3.5 h-fit">
            <h4 className="text-sm font-bold text-white flex items-center gap-2">
              <Plus className="h-4 w-4 text-sky-300" />
              Add Favourite Movie
            </h4>
            <input
              type="text"
              required
              value={favTitle}
              onChange={(e) => setFavTitle(e.target.value)}
              placeholder="Movie title"
              className="w-full rounded-xl bg-white/5 border border-white/10 px-3.5 py-2.5 text-xs text-white"
            />
            <input
              type="text"
              value={favGenre}
              onChange={(e) => setFavGenre(e.target.value)}
              placeholder="Genre or vibe (e.g. Sci-Fi, Rom-Com)"
              className="w-full rounded-xl bg-white/5 border border-white/10 px-3.5 py-2.5 text-xs text-white"
            />
            <textarea
              rows={2}
              value={favNote}
              onChange={(e) => setFavNote(e.target.value)}
              placeholder="Why we want to watch it..."
              className="w-full rounded-xl bg-white/5 border border-white/10 px-3.5 py-2.5 text-xs text-white"
            />
            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
            >
              Add to Watchlist
            </button>
          </form>

          <div className="lg:col-span-7 space-y-3">
            {extras.favoriteMovies.length === 0 ? (
              <div className="glass-panel rounded-3xl p-8 text-center text-xs text-slate-400">
                Your shared favourite movie list is empty. Add films you both want to watch!
              </div>
            ) : (
              extras.favoriteMovies.map((m) => (
                <div
                  key={m.id}
                  className="glass-panel rounded-2xl p-4 flex items-center justify-between gap-3"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={async () =>
                        onExtrasUpdated(await api.toggleFavoriteMovie(m.id, !m.watched))
                      }
                      className="mt-0.5 text-pink-300 cursor-pointer shrink-0"
                      title={m.watched ? 'Mark unwatched' : 'Mark watched'}
                    >
                      {m.watched ? <CheckCircle2 className="h-5 w-5 text-emerald-400" /> : <Circle className="h-5 w-5" />}
                    </button>
                    <div className="min-w-0">
                      <p className={`text-sm font-bold truncate ${m.watched ? 'line-through text-slate-400' : 'text-white'}`}>
                        {m.title}
                      </p>
                      {(m.genre || m.note) && (
                        <p className="text-xs text-slate-400 mt-0.5">
                          {m.genre ? `${m.genre} · ` : ''}
                          {m.note}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onPickFavoriteToWatch(m.title)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-pink-500/15 hover:bg-pink-500/25 border border-pink-400/25 text-[11px] font-medium text-pink-200 cursor-pointer"
                    >
                      <Play className="h-3 w-3" />
                      Watch
                    </button>
                    <button
                      type="button"
                      onClick={async () => onExtrasUpdated(await api.deleteFavoriteMovie(m.id))}
                      className="text-slate-400 hover:text-rose-300 p-1 cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Movie History */}
      {section === 'history' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form onSubmit={handleAddHistory} className="lg:col-span-5 glass-panel rounded-3xl p-5 space-y-3.5 h-fit">
            <h4 className="text-sm font-bold text-white flex items-center gap-2">
              <Plus className="h-4 w-4 text-purple-300" />
              Log Watched Movie
            </h4>
            <input
              type="text"
              required
              value={histTitle}
              onChange={(e) => setHistTitle(e.target.value)}
              placeholder="Movie title"
              className="w-full rounded-xl bg-white/5 border border-white/10 px-3.5 py-2.5 text-xs text-white"
            />
            <div className="flex items-center justify-between rounded-xl bg-white/5 border border-white/10 px-3.5 py-2">
              <span className="text-xs text-slate-300">Rating</span>
              <div className="flex items-center gap-1">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setHistRating(star)}
                    className="cursor-pointer"
                  >
                    <Star
                      className={`h-4 w-4 ${
                        star <= histRating ? 'fill-amber-400 text-amber-400' : 'text-slate-500'
                      }`}
                    />
                  </button>
                ))}
              </div>
            </div>
            <textarea
              rows={2}
              value={histNote}
              onChange={(e) => setHistNote(e.target.value)}
              placeholder="Thoughts or favorite moment..."
              className="w-full rounded-xl bg-white/5 border border-white/10 px-3.5 py-2.5 text-xs text-white"
            />
            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-purple-500 to-pink-500 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
            >
              Save to History
            </button>
          </form>

          <div className="lg:col-span-7 space-y-3">
            {extras.movieHistory.length === 0 ? (
              <div className="glass-panel rounded-3xl p-8 text-center text-xs text-slate-400">
                No watched movies logged yet. Click &ldquo;Log to History&rdquo; in the Movie Room or add one here!
              </div>
            ) : (
              extras.movieHistory.map((h) => (
                <div
                  key={h.id}
                  className="glass-panel rounded-2xl p-4 flex items-center justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-bold text-white">{h.title}</p>
                      {h.rating && (
                        <span className="text-xs text-amber-300 font-medium">
                          {'★'.repeat(h.rating)}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {new Date(h.watchedAt).toLocaleDateString()} {h.note ? `· ${h.note}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => onExtrasUpdated(await api.deleteMovieHistory(h.id))}
                    className="text-slate-400 hover:text-rose-300 p-1 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Shared Memories */}
      {section === 'memories' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form onSubmit={handleAddMemory} className="lg:col-span-5 glass-panel rounded-3xl p-5 space-y-3.5 h-fit">
            <h4 className="text-sm font-bold text-white flex items-center gap-2">
              <Plus className="h-4 w-4 text-pink-300" />
              Save Shared Memory
            </h4>
            <input
              type="text"
              required
              value={memTitle}
              onChange={(e) => setMemTitle(e.target.value)}
              placeholder="Memory title"
              className="w-full rounded-xl bg-white/5 border border-white/10 px-3.5 py-2.5 text-xs text-white"
            />
            <input
              type="date"
              required
              value={memDate}
              onChange={(e) => setMemDate(e.target.value)}
              className="w-full rounded-xl bg-white/5 border border-white/10 px-3.5 py-2.5 text-xs text-white"
            />
            <div className="flex flex-wrap gap-1.5">
              {MEMORY_MOODS.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMemMood(m)}
                  className={`h-8 w-8 rounded-lg text-base flex items-center justify-center cursor-pointer ${
                    memMood === m ? 'bg-pink-500/25 ring-1 ring-pink-400' : 'bg-white/5'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
            <textarea
              rows={3}
              value={memStory}
              onChange={(e) => setMemStory(e.target.value)}
              placeholder="Write down this moment so you never forget it..."
              className="w-full rounded-xl bg-white/5 border border-white/10 px-3.5 py-2.5 text-xs text-white"
            />
            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-pink-500 to-sky-500 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
            >
              Save Memory
            </button>
          </form>

          <div className="lg:col-span-7 space-y-3">
            {extras.memories.length === 0 ? (
              <div className="glass-panel rounded-3xl p-8 text-center text-xs text-slate-400">
                No shared memories yet. Capture your favorite nights together here!
              </div>
            ) : (
              extras.memories.map((mem) => (
                <div key={mem.id} className="glass-panel rounded-2xl p-4 space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <span className="text-xl">{mem.moodEmoji}</span>
                      <div>
                        <p className="text-sm font-bold text-white">{mem.title}</p>
                        <p className="text-[11px] text-slate-400">{mem.memoryDate}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => onExtrasUpdated(await api.deleteMemory(mem.id))}
                      className="text-slate-400 hover:text-rose-300 p-1 cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  {mem.story && <p className="text-xs text-slate-200/90 leading-relaxed">{mem.story}</p>}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </motion.div>
  );
}
