import express from 'express';
import { z } from 'zod';

const createRoomSchema = z.object({
  name: z.string().trim().min(2, 'Room name must be at least 2 characters.').max(50),
  togetherSince: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format.')
    .optional()
    .nullable()
    .or(z.literal('')),
});

const joinRoomSchema = z.object({
  inviteCode: z.string().trim().min(4, 'Enter a valid invitation code.').max(32),
});

const roomSettingsSchema = z.object({
  name: z.string().trim().min(2).max(50).optional(),
  togetherSince: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format.')
    .optional()
    .nullable()
    .or(z.literal('')),
});

export function createRoomsRouter({ store, requireAuth, presence }) {
  const router = express.Router();
  router.use(requireAuth);

  router.get('/current', (req, res) => {
    const room = store.getRoomSnapshotForUser(req.user.id, presence.getOnlineUserIds());
    return res.json({ room });
  });

  router.post('/', (req, res) => {
    const parsed = createRoomSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid room details.' });
    }

    try {
      const roomId = store.createPrivateRoom(req.user.id, {
        name: parsed.data.name,
        togetherSince: parsed.data.togetherSince || null,
      });
      presence.syncUserRoomMembership(req.user.id, roomId);
      const room = store.getRoomSnapshotForUser(req.user.id, presence.getOnlineUserIds());
      return res.status(201).json({ room });
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message });
    }
  });

  router.post('/join', (req, res) => {
    const parsed = joinRoomSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid invite code.' });
    }

    try {
      const roomId = store.joinRoomWithInvite(req.user.id, parsed.data.inviteCode);
      presence.syncUserRoomMembership(req.user.id, roomId);
      presence.broadcastRoomUpdate(roomId);
      const room = store.getRoomSnapshotForUser(req.user.id, presence.getOnlineUserIds());
      return res.json({ room });
    } catch (err) {
      return res.status(err.status || 403).json({ error: err.message });
    }
  });

  router.post('/invite/revoke', (req, res) => {
    try {
      const roomId = store.revokeRoomInvite(req.user.id);
      presence.broadcastRoomUpdate(roomId);
      const room = store.getRoomSnapshotForUser(req.user.id, presence.getOnlineUserIds());
      return res.json({ room });
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message });
    }
  });

  router.post('/invite/regenerate', (req, res) => {
    try {
      const roomId = store.regenerateRoomInvite(req.user.id);
      presence.broadcastRoomUpdate(roomId);
      const room = store.getRoomSnapshotForUser(req.user.id, presence.getOnlineUserIds());
      return res.json({ room });
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message });
    }
  });

  router.patch('/settings', (req, res) => {
    const parsed = roomSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid settings.' });
    }

    try {
      const roomId = store.updateRoomSettings(req.user.id, parsed.data);
      presence.broadcastRoomUpdate(roomId);
      const room = store.getRoomSnapshotForUser(req.user.id, presence.getOnlineUserIds());
      return res.json({ room });
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message });
    }
  });

  router.post('/leave', (req, res) => {
    const { previousRoomId, remainingMemberIds } = store.leaveRoom(req.user.id);
    presence.detachUserFromRoom(req.user.id, previousRoomId);
    if (previousRoomId && remainingMemberIds.length > 0) {
      presence.broadcastRoomUpdate(previousRoomId);
    }
    return res.json({ room: null });
  });

  return router;
}
