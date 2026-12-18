import type { ChatMessage, MoviePlaybackState, MovieSourceType, PrivateRoom, RoomExtras, User, VlcBridgePeerState } from './types';
import { buildApiUrl, getNativeToken, isCapacitorNative, setNativeToken, shouldUseTokenAuth } from './utils/serverConfig';

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const nativeToken = getNativeToken();
  const extraHeaders: Record<string, string> = {};
  if (nativeToken) {
    extraHeaders.Authorization = `Bearer ${nativeToken}`;
  }
  if (isCapacitorNative()) {
    extraHeaders['X-Together-Platform'] = 'capacitor';
  } else if (shouldUseTokenAuth()) {
    extraHeaders['X-Together-Platform'] = 'remote-client';
  }

  const res = await fetch(buildApiUrl(url), {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...extraHeaders,
      ...(options.headers || {}),
    },
    ...options,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Something went wrong. Please try again.');
  }
  return data as T;
}

export const api = {
  getSession() {
    return request<{ user: User; room: PrivateRoom | null }>('/api/auth/me');
  },
  async register(payload: {
    name: string;
    email: string;
    password: string;
    avatarColor: string;
    avatarEmoji: string;
  }) {
    const res = await request<{ user: User; nativeToken?: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (res.nativeToken) setNativeToken(res.nativeToken);
    return { user: res.user };
  },
  async login(payload: { email: string; password: string }) {
    const res = await request<{ user: User; nativeToken?: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (res.nativeToken) setNativeToken(res.nativeToken);
    return { user: res.user };
  },
  async logout() {
    setNativeToken(null);
    return request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  },
  updateProfile(payload: Partial<Pick<User, 'name' | 'avatarColor' | 'avatarEmoji' | 'bio' | 'notifyChat' | 'notifySound'>>) {
    return request<{ user: User; room: PrivateRoom | null }>('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },
  createRoom(payload: { name: string; togetherSince?: string }) {
    return request<{ room: PrivateRoom }>('/api/rooms', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  joinRoom(inviteCode: string) {
    return request<{ room: PrivateRoom }>('/api/rooms/join', {
      method: 'POST',
      body: JSON.stringify({ inviteCode }),
    });
  },
  revokeInvite() {
    return request<{ room: PrivateRoom }>('/api/rooms/invite/revoke', { method: 'POST' });
  },
  regenerateInvite() {
    return request<{ room: PrivateRoom }>('/api/rooms/invite/regenerate', { method: 'POST' });
  },
  updateRoomSettings(payload: { name?: string; togetherSince?: string }) {
    return request<{ room: PrivateRoom }>('/api/rooms/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },
  leaveRoom() {
    return request<{ room: null }>('/api/rooms/leave', { method: 'POST' });
  },
  getMessages() {
    return request<{ roomId: string; messages: ChatMessage[]; unreadCount: number }>('/api/chat/messages');
  },
  sendMessage(body: string, kind: 'text' | 'goodnight' = 'text') {
    return request<{ message: ChatMessage }>('/api/chat/messages', {
      method: 'POST',
      body: JSON.stringify({ body, kind }),
    });
  },
  markMessagesRead() {
    return request<{ messageIds: string[]; readAt: string | null }>('/api/chat/read', {
      method: 'POST',
    });
  },
  getIceServers() {
    return request<{ iceServers: RTCIceServer[] }>('/api/voice/ice-servers');
  },
  getMovieState() {
    return request<{ playback: MoviePlaybackState }>('/api/movie/state');
  },
  getExtras() {
    return request<RoomExtras>('/api/extras');
  },
  addSpecialDate(payload: { title: string; eventDate: string; category: string; recurring: boolean }) {
    return request<RoomExtras>('/api/extras/dates', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  deleteSpecialDate(id: string) {
    return request<RoomExtras>(`/api/extras/dates/${id}`, { method: 'DELETE' });
  },
  addFavoriteMovie(payload: { title: string; genre: string; note: string }) {
    return request<RoomExtras>('/api/extras/favorites', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  toggleFavoriteMovie(id: string, watched: boolean) {
    return request<RoomExtras>(`/api/extras/favorites/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ watched }),
    });
  },
  deleteFavoriteMovie(id: string) {
    return request<RoomExtras>(`/api/extras/favorites/${id}`, { method: 'DELETE' });
  },
  addMovieHistory(payload: { title: string; sourceType: MovieSourceType; durationSec: number; rating: number | null; note: string }) {
    return request<RoomExtras>('/api/extras/history', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  deleteMovieHistory(id: string) {
    return request<RoomExtras>(`/api/extras/history/${id}`, { method: 'DELETE' });
  },
  addMemory(payload: { title: string; memoryDate: string; moodEmoji: string; story: string }) {
    return request<RoomExtras>('/api/extras/memories', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  deleteMemory(id: string) {
    return request<RoomExtras>(`/api/extras/memories/${id}`, { method: 'DELETE' });
  },
  getVlcStatus() {
    return request<{ roomId: string; bridges: Record<string, VlcBridgePeerState> }>('/api/vlc/status');
  },
  generateVlcPairingCode() {
    return request<{ pairingCode: string; expiresAt: string }>('/api/vlc/pair/code', {
      method: 'POST',
    });
  },
  disconnectVlcBridge() {
    return request<{ roomId: string; bridges: Record<string, VlcBridgePeerState> }>('/api/vlc/disconnect', {
      method: 'POST',
    });
  },
};
