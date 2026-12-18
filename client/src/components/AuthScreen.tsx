import { useState } from 'react';
import { motion } from 'framer-motion';
import { HeartHandshake, Lock, Sparkles, ArrowRight, Eye, EyeOff, Server } from 'lucide-react';
import { api } from '../api';
import { getServerBaseUrl, isCapacitorNative, setServerBaseUrl } from '../utils/serverConfig';
import type { User } from '../types';

const EMOJI_OPTIONS = ['🌙', '✨', '🌸', '🪐', '🎧', '🍿', '💜', '🦋'];
const COLOR_OPTIONS = ['#ec4899', '#8b5cf6', '#38bdf8', '#f43f5e', '#a855f7', '#06b6d4'];

interface AuthScreenProps {
  onAuthenticated: (user: User) => void;
}

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [avatarEmoji, setAvatarEmoji] = useState('🌙');
  const [avatarColor, setAvatarColor] = useState('#ec4899');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [serverUrl, setServerUrl] = useState(() => getServerBaseUrl());
  const [showServerConfig, setShowServerConfig] = useState(() => isCapacitorNative() && !getServerBaseUrl());

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (isCapacitorNative() && !serverUrl.trim()) {
      setShowServerConfig(true);
      setError('Enter your TOGETHER Server URL first (e.g. https://your-app.onrender.com or http://192.168.1.10:4000).');
      return;
    }
    setServerBaseUrl(serverUrl);
    setLoading(true);
    try {
      const { user } =
        mode === 'login'
          ? await api.login({ email, password })
          : await api.register({ name, email, password, avatarColor, avatarEmoji });
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="relative min-h-screen flex items-center justify-center p-4 sm:p-6 overflow-hidden">
      {/* Ambient cinematic glows */}
      <div className="pointer-events-none absolute -top-32 -left-32 h-96 w-96 rounded-full bg-purple-600/25 blur-[120px]" />
      <div className="pointer-events-none absolute top-1/3 -right-24 h-80 w-80 rounded-full bg-pink-500/20 blur-[120px]" />
      <div className="pointer-events-none absolute -bottom-32 left-1/3 h-96 w-96 rounded-full bg-sky-500/15 blur-[130px]" />

      <motion.div
        initial={{ opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: 'easeOut' }}
        className="w-full max-w-md love-card glow-ring rounded-3xl p-6 sm:p-8 relative z-10"
      >
        <div className="flex flex-col items-center text-center mb-7">
          <div className="h-14 w-14 rounded-2xl bg-gradient-to-br from-pink-500 via-rose-500 to-purple-500 p-[1px] mb-4 shadow-lg shadow-pink-500/30 float-slow">
            <div className="h-full w-full rounded-2xl bg-[#110622] flex items-center justify-center">
              <HeartHandshake className="h-7 w-7 text-pink-300 heart-beat" />
            </div>
          </div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-pink-500/15 border border-pink-400/25 text-[11px] font-medium tracking-widest uppercase text-pink-200 mb-3">
            <Sparkles className="h-3 w-3 text-pink-300" />
            Your Private World For Two ♥
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight bg-gradient-to-r from-white via-pink-200 to-sky-200 bg-clip-text text-transparent">
            TOGETHER
          </h1>
          <p className="text-sm text-slate-300/80 mt-1.5">
            Even miles apart, together on one screen.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-black/40 border border-white/10 mb-6">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`py-2.5 text-sm font-medium rounded-xl transition-all cursor-pointer ${
              mode === 'login'
                ? 'bg-gradient-to-r from-pink-500/90 to-purple-600/90 text-white shadow-md shadow-pink-500/20'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setError(null);
            }}
            className={`py-2.5 text-sm font-medium rounded-xl transition-all cursor-pointer ${
              mode === 'register'
                ? 'bg-gradient-to-r from-pink-500/90 to-purple-600/90 text-white shadow-md shadow-pink-500/20'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Create Account
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'register' && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              className="space-y-4"
            >
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Your Display Name
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={40}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Aarav or Meera"
                  className="w-full rounded-xl bg-white/5 border border-white/10 px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-pink-400/70 focus:ring-2 focus:ring-pink-500/20 transition"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Avatar Icon
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {EMOJI_OPTIONS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => setAvatarEmoji(emoji)}
                        className={`h-8 w-8 rounded-lg text-base flex items-center justify-center transition cursor-pointer ${
                          avatarEmoji === emoji
                            ? 'bg-pink-500/25 ring-1 ring-pink-400 scale-105'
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
                  <div className="flex flex-wrap gap-2 pt-1">
                    {COLOR_OPTIONS.map((color) => (
                      <button
                        key={color}
                        type="button"
                        onClick={() => setAvatarColor(color)}
                        style={{ backgroundColor: color }}
                        className={`h-7 w-7 rounded-full transition cursor-pointer ${
                          avatarColor === color
                            ? 'ring-2 ring-white ring-offset-2 ring-offset-[#120a24] scale-110'
                            : 'opacity-75 hover:opacity-100'
                        }`}
                        aria-label={`Select color ${color}`}
                      />
                    ))}
                  </div>
                </div>
              </div>
            </motion.div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full rounded-xl bg-white/5 border border-white/10 px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400/70 focus:ring-2 focus:ring-sky-500/20 transition"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Password</label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'register' ? 'At least 8 characters' : 'Enter your password'}
                className="w-full rounded-xl bg-white/5 border border-white/10 px-4 py-3 pr-11 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-pink-400/70 focus:ring-2 focus:ring-pink-500/20 transition"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white p-1 cursor-pointer"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {error && (
            <div className="rounded-xl bg-rose-500/15 border border-rose-400/30 px-3.5 py-2.5 text-xs text-rose-200">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3.5 rounded-xl font-semibold text-sm text-white bg-gradient-to-r from-pink-500 via-purple-500 to-sky-500 hover:brightness-110 active:scale-[0.99] transition flex items-center justify-center gap-2 shadow-lg shadow-pink-500/25 disabled:opacity-60 cursor-pointer"
          >
            {loading ? 'Please wait...' : mode === 'login' ? 'Enter Your Space' : 'Create Private Account'}
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        <div className="mt-6 pt-5 border-t border-white/10 space-y-3">
          <div className="flex items-center justify-center gap-2 text-xs text-slate-400">
            <Lock className="h-3.5 w-3.5 text-sky-300" />
            <span>Audio-only private space · No cameras · Encrypted sessions</span>
          </div>

          <div className="text-center">
            <button
              type="button"
              onClick={() => setShowServerConfig((v) => !v)}
              className="inline-flex items-center gap-1.5 text-[11px] text-slate-400 hover:text-sky-300 transition cursor-pointer"
            >
              <Server className="h-3 w-3" />
              {showServerConfig ? 'Hide Server URL' : 'Server Connection Settings'}
            </button>
          </div>

          {showServerConfig && (
            <div className="rounded-xl bg-black/35 border border-white/10 p-3 space-y-1.5 text-left">
              <label className="block text-[11px] font-medium text-slate-300">
                TOGETHER Server URL (leave blank in browser)
              </label>
              <input
                type="url"
                value={serverUrl}
                onChange={(e) => {
                  setServerUrl(e.target.value);
                  setServerBaseUrl(e.target.value);
                }}
                placeholder="https://your-server.example.com"
                className="w-full rounded-lg bg-white/5 border border-white/10 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400/70"
              />
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
}
