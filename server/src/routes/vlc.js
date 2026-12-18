import crypto from 'node:crypto';
import express from 'express';
import { z } from 'zod';
import {
  generateVlcPairingCode,
  hashInviteCode,
  normalizeInviteCode,
  signVlcBridgeToken,
} from '../security.js';

const exchangeSchema = z.object({
  pairingCode: z.string().trim().min(4).max(32),
  deviceName: z.string().trim().min(1).max(60).optional().default('Windows VLC'),
});

export function createVlcRouter({ store, requireAuth, presence }) {
  const router = express.Router();
  // Map<codeHash, { userId, roomId, expiresAt }>
  const pairingCodes = new Map();

  function purgeExpiredCodes() {
    const now = Date.now();
    for (const [hash, entry] of pairingCodes.entries()) {
      if (entry.expiresAt <= now) {
        pairingCodes.delete(hash);
      }
    }
  }

  router.get('/status', requireAuth, (req, res) => {
    const roomId = store.getUserRoomId(req.user.id);
    if (!roomId) {
      return res.status(403).json({ error: 'Join a private room first.' });
    }
    return res.json({
      roomId,
      bridges: presence.getRoomVlcStateObject(roomId),
    });
  });

  router.post('/pair/code', requireAuth, (req, res) => {
    purgeExpiredCodes();
    const roomId = store.getUserRoomId(req.user.id);
    if (!roomId) {
      return res.status(403).json({ error: 'Join a private room before pairing VLC.' });
    }

    // Remove any previous unredeemed pairing code for this user
    for (const [hash, entry] of pairingCodes.entries()) {
      if (entry.userId === req.user.id) {
        pairingCodes.delete(hash);
      }
    }

    const pairingCode = generateVlcPairingCode();
    const expiresAt = Date.now() + 5 * 60 * 1000;
    pairingCodes.set(hashInviteCode(pairingCode), {
      userId: req.user.id,
      roomId,
      expiresAt,
    });

    return res.status(201).json({
      pairingCode,
      expiresAt: new Date(expiresAt).toISOString(),
    });
  });

  router.post('/pair/exchange', (req, res) => {
    purgeExpiredCodes();
    const parsed = exchangeSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid pairing code format.' });
    }

    const codeHash = hashInviteCode(normalizeInviteCode(parsed.data.pairingCode));
    const entry = pairingCodes.get(codeHash);
    if (!entry || entry.expiresAt <= Date.now()) {
      pairingCodes.delete(codeHash);
      return res.status(403).json({ error: 'Invalid or expired VLC pairing code.' });
    }

    // Single-use: consume immediately
    pairingCodes.delete(codeHash);

    const currentRoomId = store.getUserRoomId(entry.userId);
    if (!currentRoomId || currentRoomId !== entry.roomId) {
      return res.status(403).json({ error: 'Room membership is no longer active.' });
    }

    const user = store.findUserById(entry.userId);
    if (!user) {
      return res.status(403).json({ error: 'Account no longer exists.' });
    }

    const deviceId = crypto.randomUUID();
    const bridgeToken = signVlcBridgeToken({
      userId: user.id,
      roomId: currentRoomId,
      deviceId,
      deviceName: parsed.data.deviceName,
    });

    return res.json({
      bridgeToken,
      deviceId,
      roomId: currentRoomId,
      user: { id: user.id, name: user.name },
    });
  });

  router.post('/disconnect', requireAuth, (req, res) => {
    const roomId = store.getUserRoomId(req.user.id);
    if (!roomId) {
      return res.status(403).json({ error: 'You are not inside a private room.' });
    }
    presence.disconnectUserVlcBridges(req.user.id, roomId);
    return res.json({
      roomId,
      bridges: presence.getRoomVlcStateObject(roomId),
    });
  });

  return router;
}
