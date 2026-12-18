import { useEffect, useState } from 'react';
import { CalendarHeart, KeyRound, LogOut, PlusCircle, ShieldCheck, Sparkles, Wifi } from 'lucide-react';
import { api } from '../api';
import type { PrivateRoom, User } from '../types';

interface RoomLobbyProps {
  user: User;
  onRoomReady: (room: PrivateRoom) => void;
  onLogout: () => void;
}

export function RoomLobby({ user, onRoomReady, onLogout }: RoomLobbyProps) {
  const [roomName, setRoomName] = useState('Our Midnight Cinema');
  const [togetherSince, setTogetherSince] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [busyAction, setBusyAction] = useState<'create' | 'join' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lanUrl, setLanUrl] = useState<string | null>(null);

  useEffect(() => {
    window.togetherDesktop?.getDesktopInfo().then((info) => {
      if (info?.lanUrls?.length) setLanUrl(info.lanUrls[0]);
    }).catch(() => undefined);
  }, []);

  async function handleCreateRoom(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusyAction('create');
    try {
      const { room } = await api.createRoom({
        name: roomName,
        togetherSince: togetherSince || undefined,
      });
      onRoomReady(room);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create private room.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleJoinRoom(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusyAction('join');
    try {
      const { room } = await api.joinRoom(inviteCode);
      onRoomReady(room);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid or expired invitation code.');
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <div className="relative min-h-screen px-4 py-8 sm:p-8 flex flex-col items-center justify-center overflow-hidden bg-[radial-gradient(ellipse_at_top,_rgba(168,85,247,0.18),_transparent_55%)]">

      <div className="w-full max-w-4xl relative z-10">
        {/* Top welcome bar */}
        <div className="flex items-center justify-between gap-4 mb-6 glass-panel rounded-2xl px-4 sm:px-5 py-3.5">
          <div className="flex items-center gap-3.5 min-w-0">
            <img
              src="/icon.svg"
              alt="TOGETHER couple icon"
              className="h-11 w-11 rounded-2xl shrink-0 shadow-md shadow-pink-500/20"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-xs uppercase tracking-widest text-pink-300 font-bold">
                  TOGETHER
                </p>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-pink-500/15 border border-pink-400/25 text-pink-200 font-medium">
                  by Dc prajwal ♥
                </span>
              </div>
              <h2 className="text-base sm:text-lg font-bold text-white truncate">
                Hi {user.name} {user.avatarEmoji}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-slate-300 hover:text-white transition cursor-pointer shrink-0"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>

        <div className="text-center mb-7">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-sky-500/10 border border-sky-400/25 text-xs text-sky-200 mb-3">
            <ShieldCheck className="h-3.5 w-3.5" />
            Just the 2 of You · Private Space
          </div>
          <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white">
            Step Into Your Couple Room
          </h1>
          <p className="text-sm text-slate-300/85 mt-2 max-w-xl mx-auto">
            Create your private room in 1 tap and send the code to your partner — or paste the code
            your partner sent you below.
          </p>
          {lanUrl && (
            <div className="mt-3 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/5 border border-white/10 text-xs text-slate-300">
              <Wifi className="h-3.5 w-3.5 text-emerald-300" />
              <span>Android / Wi-Fi Server URL: <code className="text-sky-200 font-mono">{lanUrl}</code></span>
            </div>
          )}
        </div>

        {error && (
          <div className="mb-6 rounded-2xl bg-rose-500/15 border border-rose-400/35 px-4 py-3 text-sm text-rose-200 text-center">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Create Private Room */}
          <form
            onSubmit={handleCreateRoom}
            className="glass-panel rounded-3xl p-6 sm:p-7 flex flex-col justify-between"
          >
            <div>
              <div className="h-11 w-11 rounded-2xl bg-pink-500/15 border border-pink-400/30 flex items-center justify-center mb-4">
                <PlusCircle className="h-5 w-5 text-pink-300" />
              </div>
              <h3 className="text-xl font-bold text-white">Create Private Room</h3>
              <p className="text-xs text-slate-300/75 mt-1 mb-5">
                Start a brand-new encrypted room and generate an invitation code for your partner.
              </p>

              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Room Name
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={50}
                    value={roomName}
                    onChange={(e) => setRoomName(e.target.value)}
                    placeholder="Our Midnight Cinema"
                    className="w-full rounded-xl bg-white/5 border border-white/10 px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-pink-400/70 focus:ring-2 focus:ring-pink-500/20"
                  />
                </div>
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-medium text-slate-300 mb-1.5">
                    <CalendarHeart className="h-3.5 w-3.5 text-pink-300" />
                    Together Since (Optional)
                  </label>
                  <input
                    type="date"
                    value={togetherSince}
                    onChange={(e) => setTogetherSince(e.target.value)}
                    className="w-full rounded-xl bg-white/5 border border-white/10 px-4 py-3 text-sm text-white focus:outline-none focus:border-pink-400/70 focus:ring-2 focus:ring-pink-500/20"
                  />
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={busyAction !== null}
              className="mt-6 w-full py-3.5 rounded-xl font-semibold text-sm text-white bg-gradient-to-r from-pink-500 to-purple-600 hover:brightness-110 transition shadow-lg shadow-pink-500/20 disabled:opacity-60 cursor-pointer"
            >
              {busyAction === 'create' ? 'Creating Room...' : 'Create Room & Get Invite Code'}
            </button>
          </form>

          {/* Join Private Room */}
          <form
            onSubmit={handleJoinRoom}
            className="glass-panel rounded-3xl p-6 sm:p-7 flex flex-col justify-between"
          >
            <div>
              <div className="h-11 w-11 rounded-2xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center mb-4">
                <KeyRound className="h-5 w-5 text-sky-300" />
              </div>
              <h3 className="text-xl font-bold text-white">Join With Invite Code</h3>
              <p className="text-xs text-slate-300/75 mt-1 mb-5">
                Paste the invitation code your partner shared. Once 2 members join, the room
                automatically locks out strangers.
              </p>

              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Invitation Code
                  </label>
                  <input
                    type="text"
                    required
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                    placeholder="TGTH-XXXX-XXXX"
                    className="w-full rounded-xl bg-white/5 border border-white/10 px-4 py-3 text-sm font-mono tracking-wider text-sky-200 placeholder:text-slate-500 focus:outline-none focus:border-sky-400/70 focus:ring-2 focus:ring-sky-500/20"
                  />
                </div>

                <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-4 text-xs text-slate-300/80 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-pink-200 font-medium">
                    <Sparkles className="h-3.5 w-3.5" />
                    Privacy Guarantee
                  </div>
                  <p>
                    Only people with a valid, unrevoked code can enter—and never more than 2 total
                    members.
                  </p>
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={busyAction !== null}
              className="mt-6 w-full py-3.5 rounded-xl font-semibold text-sm text-white bg-gradient-to-r from-sky-500 to-indigo-600 hover:brightness-110 transition shadow-lg shadow-sky-500/20 disabled:opacity-60 cursor-pointer"
            >
              {busyAction === 'join' ? 'Joining Private Room...' : 'Join Partner Room'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
