import express from 'express';
import { config } from '../config.js';

export function createVoiceRouter({ requireAuth }) {
  const router = express.Router();
  router.use(requireAuth);

  router.get('/ice-servers', (_req, res) => {
    const iceServers = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
    ];

    if (config.turnUrl) {
      const turnEntry = { urls: config.turnUrl };
      if (config.turnUsername) turnEntry.username = config.turnUsername;
      if (config.turnCredential) turnEntry.credential = config.turnCredential;
      iceServers.push(turnEntry);
    }

    res.json({ iceServers });
  });

  return router;
}
