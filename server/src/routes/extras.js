import express from 'express';
import { z } from 'zod';

const specialDateSchema = z.object({
  title: z.string().trim().min(1, 'Title is required.').max(80),
  eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format.'),
  category: z.string().trim().min(1).max(32).optional().default('Anniversary'),
  recurring: z.boolean().optional().default(true),
});

const favoriteMovieSchema = z.object({
  title: z.string().trim().min(1, 'Movie title is required.').max(120),
  genre: z.string().trim().max(40).optional().default(''),
  note: z.string().trim().max(240).optional().default(''),
});

const favoritePatchSchema = z.object({
  watched: z.boolean(),
});

const movieHistorySchema = z.object({
  title: z.string().trim().min(1, 'Movie title is required.').max(120),
  sourceType: z.enum(['url', 'local', 'watchparty', 'vlc']).optional().default('url'),
  durationSec: z.number().min(0).optional().default(0),
  rating: z.number().int().min(1).max(5).nullable().optional().default(null),
  note: z.string().trim().max(300).optional().default(''),
});

const memorySchema = z.object({
  title: z.string().trim().min(1, 'Title is required.').max(100),
  memoryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format.'),
  moodEmoji: z.string().min(1).max(8).optional().default('💜'),
  story: z.string().trim().max(1000).optional().default(''),
});

export function createExtrasRouter({ store, requireAuth, io }) {
  const router = express.Router();
  router.use(requireAuth);

  function broadcastExtras(roomId) {
    io.to(`room:${roomId}`).emit('extras:updated', { roomId });
  }

  router.get('/', (req, res) => {
    try {
      const data = store.listExtrasForUser(req.user.id);
      return res.json(data);
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message });
    }
  });

  router.post('/dates', (req, res) => {
    const parsed = specialDateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid date.' });
    }
    try {
      const roomId = store.addSpecialDate(req.user.id, parsed.data);
      broadcastExtras(roomId);
      return res.status(201).json(store.listExtrasForUser(req.user.id));
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message });
    }
  });

  router.delete('/dates/:id', (req, res) => {
    try {
      const roomId = store.deleteSpecialDate(req.user.id, req.params.id);
      broadcastExtras(roomId);
      return res.json(store.listExtrasForUser(req.user.id));
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message });
    }
  });

  router.post('/favorites', (req, res) => {
    const parsed = favoriteMovieSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid movie.' });
    }
    try {
      const roomId = store.addFavoriteMovie(req.user.id, parsed.data);
      broadcastExtras(roomId);
      return res.status(201).json(store.listExtrasForUser(req.user.id));
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message });
    }
  });

  router.patch('/favorites/:id', (req, res) => {
    const parsed = favoritePatchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid update.' });
    }
    try {
      const roomId = store.toggleFavoriteMovie(req.user.id, req.params.id, parsed.data.watched);
      broadcastExtras(roomId);
      return res.json(store.listExtrasForUser(req.user.id));
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message });
    }
  });

  router.delete('/favorites/:id', (req, res) => {
    try {
      const roomId = store.deleteFavoriteMovie(req.user.id, req.params.id);
      broadcastExtras(roomId);
      return res.json(store.listExtrasForUser(req.user.id));
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message });
    }
  });

  router.post('/history', (req, res) => {
    const parsed = movieHistorySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid history entry.' });
    }
    try {
      const roomId = store.addMovieHistory(req.user.id, parsed.data);
      broadcastExtras(roomId);
      return res.status(201).json(store.listExtrasForUser(req.user.id));
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message });
    }
  });

  router.delete('/history/:id', (req, res) => {
    try {
      const roomId = store.deleteMovieHistory(req.user.id, req.params.id);
      broadcastExtras(roomId);
      return res.json(store.listExtrasForUser(req.user.id));
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message });
    }
  });

  router.post('/memories', (req, res) => {
    const parsed = memorySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid memory.' });
    }
    try {
      const roomId = store.addMemory(req.user.id, parsed.data);
      broadcastExtras(roomId);
      return res.status(201).json(store.listExtrasForUser(req.user.id));
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message });
    }
  });

  router.delete('/memories/:id', (req, res) => {
    try {
      const roomId = store.deleteMemory(req.user.id, req.params.id);
      broadcastExtras(roomId);
      return res.json(store.listExtrasForUser(req.user.id));
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message });
    }
  });

  return router;
}
