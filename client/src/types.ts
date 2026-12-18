export interface User {
  id: string;
  email: string;
  name: string;
  avatarColor: string;
  avatarEmoji: string;
  bio: string;
  notifyChat: boolean;
  notifySound: boolean;
  lastSeenAt: string;
  createdAt: string;
}

export interface RoomMember {
  id: string;
  name: string;
  role: 'host' | 'partner';
  avatarColor: string;
  avatarEmoji: string;
  bio: string;
  joinedAt: string;
  lastSeenAt: string;
  isOnline: boolean;
  isSelf: boolean;
}

export interface PrivateRoom {
  id: string;
  name: string;
  togetherSince: string | null;
  createdAt: string;
  myRole: 'host' | 'partner';
  memberCount: number;
  maxMembers: number;
  hasActiveInvite: boolean;
  inviteCode: string | null;
  inviteRevokedAt: string | null;
  members: RoomMember[];
}

export interface ChatMessage {
  id: string;
  roomId: string;
  senderId: string;
  kind: 'text' | 'goodnight';
  body: string;
  createdAt: string;
  deliveredAt: string | null;
  readAt: string | null;
}

export type MovieSourceType = 'url' | 'local' | 'watchparty' | 'vlc';

export interface MoviePlaybackState {
  roomId: string;
  title: string;
  sourceType: MovieSourceType;
  mediaUrl: string;
  status: 'idle' | 'playing' | 'paused';
  positionSec: number;
  durationSec: number;
  playbackRate: number;
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface SpecialDate {
  id: string;
  title: string;
  eventDate: string;
  category: string;
  recurring: boolean;
  createdAt: string;
}

export interface FavoriteMovie {
  id: string;
  title: string;
  genre: string;
  note: string;
  watched: boolean;
  createdAt: string;
}

export interface MovieHistoryItem {
  id: string;
  title: string;
  sourceType: MovieSourceType;
  durationSec: number;
  rating: number | null;
  note: string;
  watchedAt: string;
}

export interface SharedMemory {
  id: string;
  title: string;
  memoryDate: string;
  moodEmoji: string;
  story: string;
  createdAt: string;
}

export interface RoomExtras {
  roomId: string;
  specialDates: SpecialDate[];
  favoriteMovies: FavoriteMovie[];
  movieHistory: MovieHistoryItem[];
  memories: SharedMemory[];
}

export interface VlcBridgePeerState {
  connected: boolean;
  deviceId: string;
  deviceName: string;
  state: 'playing' | 'paused' | 'stopped';
  positionSec: number;
  durationSec: number;
  mediaTitle: string;
  updatedAt: number;
}

export type ActiveTab = 'room' | 'chat' | 'watch' | 'vlc' | 'journal' | 'profile';

declare global {
  interface Window {
    togetherDesktop?: {
      isDesktopApp: boolean;
      startVlcSync: (opts: { pairingCode: string; serverUrl: string }) => Promise<{ ok: boolean; error?: string }>;
      pickAndPlayVlcMovie: (opts: {
        pairingCode: string;
        serverUrl: string;
      }) => Promise<{ ok: boolean; fileName?: string; canceled?: boolean; error?: string }>;
      stopVlcSync: () => Promise<{ ok: boolean }>;
      startLongDistanceTunnel: () => Promise<{
        ok: boolean;
        url?: string;
        needsCloudflared?: boolean;
        error?: string;
      }>;
      stopLongDistanceTunnel: () => Promise<{ ok: boolean }>;
      getDesktopInfo: () => Promise<{
        localUrl: string;
        lanUrls: string[];
        longDistanceUrl?: string | null;
      }>;
    };
  }
}
