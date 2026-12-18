import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { config } from './config.js';
import { createDatabase } from './db.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { createRateLimiter } from './middleware/rateLimit.js';
import { createAuthRouter } from './routes/auth.js';
import { createChatRouter } from './routes/chat.js';
import { createExtrasRouter } from './routes/extras.js';
import { createMovieRouter } from './routes/movie.js';
import { createRoomsRouter } from './routes/rooms.js';
import { createVlcRouter } from './routes/vlc.js';
import { createVoiceRouter } from './routes/voice.js';
import { setupSocketServer } from './socket.js';

export function createTogetherApp({ dbPath = config.dbPath, authRateLimitMax = 30 } = {}) {
  const app = express();
  app.set('trust proxy', 1);
  const server = http.createServer(app);
  const store = createDatabase(dbPath);
  const { io, presence } = setupSocketServer(server, store);
  const requireAuth = createAuthMiddleware(store);
  const sensitiveLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: authRateLimitMax });

  app.use(
    helmet({
      contentSecurityPolicy: false,
    })
  );
  app.use(
    cors({
      origin: config.clientOrigins,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, app: 'TOGETHER', phase: 7 });
  });

  const apkDownloadPath = path.resolve(path.dirname(config.clientDistPath), '..', 'server', 'downloads', 'TOGETHER-Android.apk');
  app.get('/download/TOGETHER-Android.apk', (_req, res) => {
    if (!fs.existsSync(apkDownloadPath)) {
      return res.status(404).json({ error: 'Android APK is not uploaded to server yet.' });
    }
    return res.download(apkDownloadPath, 'TOGETHER-Android.apk');
  });

  app.use('/api/auth/login', sensitiveLimiter);
  app.use('/api/auth/register', sensitiveLimiter);
  app.use('/api/rooms/join', sensitiveLimiter);
  app.use('/api/vlc/pair/exchange', sensitiveLimiter);

  app.use('/api/auth', createAuthRouter({ store, requireAuth, presence }));
  app.use('/api/rooms', createRoomsRouter({ store, requireAuth, presence }));
  app.use('/api/chat', createChatRouter({ store, requireAuth, io, presence }));
  app.use('/api/voice', createVoiceRouter({ requireAuth }));
  app.use('/api/extras', createExtrasRouter({ store, requireAuth, io }));
  app.use('/api/movie', createMovieRouter({ store, requireAuth }));
  app.use('/api/vlc', createVlcRouter({ store, requireAuth, presence }));

  if (fs.existsSync(config.clientDistPath)) {
    app.use(express.static(config.clientDistPath));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/socket.io/')) {
        return next();
      }
      return res.sendFile(path.join(config.clientDistPath, 'index.html'));
    });
  }

  return { app, server, io, store, presence };
}
