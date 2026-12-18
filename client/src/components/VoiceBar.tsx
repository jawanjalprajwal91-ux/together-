import {
  Mic,
  MicOff,
  PhoneOff,
  RefreshCw,
  Shield,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { VoiceConnectionState, VoicePeerState } from '../hooks/useVoiceChat';
import type { RoomMember } from '../types';

interface VoiceBarProps {
  partner?: RoomMember;
  micOn: boolean;
  muted: boolean;
  connectionState: VoiceConnectionState;
  error: string | null;
  partnerVoice: VoicePeerState;
  localSpeaking: boolean;
  speakerVolume: number;
  onTurnMicOn: () => void;
  onTurnMicOff: () => void;
  onToggleMute: () => void;
  onReconnect: () => void;
  onVolumeChange: (v: number) => void;
}

function getStatusDisplay(
  connectionState: VoiceConnectionState,
  micOn: boolean,
  partnerVoice: VoicePeerState
): { label: string; tone: string } {
  if (connectionState === 'error') return { label: 'Mic Permission Needed', tone: 'text-rose-300' };
  if (connectionState === 'requesting_mic') return { label: 'Requesting Mic...', tone: 'text-amber-300' };
  if (connectionState === 'connected') return { label: 'Voice Connected (Encrypted)', tone: 'text-emerald-300' };
  if (connectionState === 'reconnecting') return { label: 'Reconnecting Voice...', tone: 'text-amber-300' };
  if (connectionState === 'connecting') return { label: 'Connecting Voice...', tone: 'text-sky-300' };
  if (connectionState === 'waiting_partner') return { label: 'Mic Ready · Waiting for Partner', tone: 'text-sky-200' };
  if (!micOn && partnerVoice.micOn) return { label: 'Partner Mic On · Listening', tone: 'text-pink-200' };
  return { label: 'Mic Off · Tap to Talk', tone: 'text-slate-300' };
}

export function VoiceBar({
  partner,
  micOn,
  muted,
  connectionState,
  error,
  partnerVoice,
  localSpeaking,
  speakerVolume,
  onTurnMicOn,
  onTurnMicOff,
  onToggleMute,
  onReconnect,
  onVolumeChange,
}: VoiceBarProps) {
  const status = getStatusDisplay(connectionState, micOn, partnerVoice);

  return (
    <div className="glass-panel rounded-2xl px-4 py-3 mb-5 border border-white/10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Left: Status & Partner Voice State */}
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`h-10 w-10 rounded-xl flex items-center justify-center border transition shrink-0 ${
              micOn
                ? muted
                  ? 'bg-amber-500/15 border-amber-400/35 text-amber-200'
                  : localSpeaking
                    ? 'bg-emerald-500/25 border-emerald-400/60 text-emerald-200 shadow-[0_0_16px_rgba(52,211,153,0.45)]'
                    : 'bg-pink-500/20 border-pink-400/40 text-pink-200'
                : 'bg-white/5 border-white/10 text-slate-400'
            }`}
          >
            {micOn && !muted ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`text-xs font-semibold ${status.tone}`}>{status.label}</span>
              <span className="inline-flex items-center gap-1 text-[10px] text-slate-400 px-2 py-0.5 rounded-full bg-white/5">
                <Shield className="h-2.5 w-2.5 text-sky-300" />
                Audio-Only
              </span>
            </div>

            <p className="text-[11px] text-slate-400 truncate mt-0.5">
              {partner
                ? partnerVoice.micOn
                  ? partnerVoice.muted
                    ? `${partner.name}'s mic is muted`
                    : `${partner.name}'s mic is live`
                  : `${partner.name}'s mic is off`
                : 'No partner connected yet'}
            </p>
          </div>
        </div>

        {/* Right: Explicit Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Speaker Volume */}
          <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/5 border border-white/10">
            <button
              type="button"
              onClick={() => onVolumeChange(speakerVolume > 0 ? 0 : 1)}
              className="text-slate-300 hover:text-white cursor-pointer"
              aria-label={speakerVolume > 0 ? 'Mute partner speaker' : 'Unmute partner speaker'}
            >
              {speakerVolume > 0 ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5 text-rose-300" />}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={speakerVolume}
              onChange={(e) => onVolumeChange(Number(e.target.value))}
              className="w-16 accent-sky-400 cursor-pointer"
              aria-label="Partner audio volume"
            />
          </div>

          {(connectionState === 'reconnecting' || connectionState === 'connecting') && (
            <button
              type="button"
              onClick={onReconnect}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/30 text-xs font-medium text-amber-200 transition cursor-pointer"
              title="Retry voice connection"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </button>
          )}

          {micOn ? (
            <>
              <button
                type="button"
                onClick={onToggleMute}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                  muted
                    ? 'bg-amber-500/20 border-amber-400/40 text-amber-200 hover:bg-amber-500/30'
                    : 'bg-white/10 border-white/15 text-white hover:bg-white/15'
                }`}
              >
                {muted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5 text-emerald-300" />}
                {muted ? 'Unmute' : 'Mute'}
              </button>
              <button
                type="button"
                onClick={onTurnMicOff}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/35 text-xs font-semibold text-rose-200 transition cursor-pointer"
              >
                <PhoneOff className="h-3.5 w-3.5" />
                Mic Off
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onTurnMicOn}
              disabled={connectionState === 'requesting_mic'}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-pink-500 to-sky-500 hover:brightness-110 text-xs font-semibold text-white shadow-md shadow-pink-500/20 transition cursor-pointer disabled:opacity-60"
            >
              <Mic className="h-3.5 w-3.5" />
              {connectionState === 'requesting_mic' ? 'Allow Mic...' : 'Turn Mic On'}
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="mt-2.5 rounded-xl bg-rose-500/15 border border-rose-400/30 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}
    </div>
  );
}
