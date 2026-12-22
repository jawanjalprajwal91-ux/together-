import { registerPlugin } from '@capacitor/core';

export interface TogetherLibVlcPluginInterface {
  pickAndLoadMedia(): Promise<{ title: string; fileSize: number; mimeType: string }>;
  loadUrlMedia(opts: { url: string; autoFullscreen?: boolean }): Promise<void>;
  readMediaChunk(opts: { offset: number; length: number }): Promise<{ dataBase64: string; bytesRead: number }>;
  startRemoteStream(opts: {
    streamId: string;
    fileSize: number;
    mimeType: string;
    autoFullscreen?: boolean;
  }): Promise<void>;
  provideStreamChunk(opts: { reqId: string; dataBase64: string }): Promise<void>;
  stopRemoteStream(): Promise<void>;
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
    cb: (data: {
      action: 'toggleMic' | 'turnMicOff' | 'sendChat' | 'markChatRead' | 'videoError' | 'fullscreenChanged';
      body?: string;
    }) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    eventName: 'streamChunkRequest',
    cb: (data: { streamId: string; reqId: string; offset: number; length: number }) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

export const TogetherLibVlc = registerPlugin<TogetherLibVlcPluginInterface>('TogetherLibVlc');
