import { useEffect, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { api } from './api';
import { AuthScreen } from './components/AuthScreen';
import { PrivateSpace } from './components/PrivateSpace';
import { RoomLobby } from './components/RoomLobby';
import { getNativeToken, getServerBaseUrl, shouldUseTokenAuth } from './utils/serverConfig';
import type { PrivateRoom, User } from './types';

export function App() {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [room, setRoom] = useState<PrivateRoom | null>(null);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [socketConnected, setSocketConnected] = useState(false);

  async function refreshSession() {
    if (shouldUseTokenAuth() && !getNativeToken()) {
      setUser(null);
      setRoom(null);
      setLoading(false);
      return;
    }
    try {
      const data = await api.getSession();
      setUser(data.user);
      setRoom(data.room);
    } catch {
      setUser(null);
      setRoom(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refreshSession();
  }, []);

  useEffect(() => {
    if (!user) {
      setSocket(null);
      setSocketConnected(false);
      return;
    }

    const serverBase = getServerBaseUrl();
    const nativeToken = getNativeToken();
    const clientSocket: Socket = io(serverBase || undefined, {
      withCredentials: true,
      auth: nativeToken ? { webToken: nativeToken } : undefined,
      transports: ['websocket', 'polling'],
    });

    setSocket(clientSocket);
    clientSocket.on('connect', () => setSocketConnected(true));
    clientSocket.on('disconnect', () => setSocketConnected(false));
    clientSocket.on('room:updated', (payload: { room: PrivateRoom | null }) => {
      setRoom(payload.room);
    });

    return () => {
      clientSocket.disconnect();
      setSocket(null);
    };
  }, [user?.id]);

  async function handleLogout() {
    await api.logout().catch(() => undefined);
    setUser(null);
    setRoom(null);
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#07040f]">
        <div className="flex flex-col items-center gap-3">
          <div className="h-10 w-10 rounded-full border-2 border-pink-400/30 border-t-pink-400 animate-spin" />
          <p className="text-xs tracking-widest uppercase text-slate-400">Loading TOGETHER...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        onAuthenticated={async (authenticatedUser) => {
          setUser(authenticatedUser);
          await refreshSession();
        }}
      />
    );
  }

  if (!room) {
    return (
      <RoomLobby
        user={user}
        onRoomReady={(createdOrJoined) => setRoom(createdOrJoined)}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <PrivateSpace
      user={user}
      room={room}
      socket={socket}
      socketConnected={socketConnected}
      onUserUpdated={setUser}
      onRoomUpdated={setRoom}
      onLogout={handleLogout}
    />
  );
}

export default App;
