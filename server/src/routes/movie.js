import express from 'express';

export function createMovieRouter({ store, requireAuth }) {
  const router = express.Router();
  router.use(requireAuth);

  router.get('/state', (req, res) => {
    const roomId = store.getUserRoomId(req.user.id);
    if (!roomId) {
      return res.status(403).json({ error: 'Join a private room first.' });
    }
    const playback = store.getRoomPlayback(roomId);
    return res.json({ playback });
  });

  return router;
}
