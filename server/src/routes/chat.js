import express from 'express';
import { z } from 'zod';

const sendMessageSchema = z.object({
  body: z.string().trim().min(1, 'Message cannot be empty.').max(2000),
  kind: z.enum(['text', 'goodnight']).optional().default('text'),
});

export function createChatRouter({ store, requireAuth, io, presence }) {
  const router = express.Router();
  router.use(requireAuth);

  router.get('/messages', (req, res) => {
    try {
      const roomId = store.getUserRoomId(req.user.id);
      if (!roomId) {
        return res.status(403).json({ error: 'Join a private room to access private messages.' });
      }

      const delivered = store.markRoomMessagesDelivered(roomId, req.user.id);
      if (delivered.messageIds.length > 0) {
        io.to(`room:${roomId}`).emit('chat:delivered', {
          roomId,
          messageIds: delivered.messageIds,
          deliveredAt: delivered.deliveredAt,
        });
      }

      const data = store.listMessagesForUser(req.user.id);
      return res.json(data);
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message });
    }
  });

  router.post('/messages', (req, res) => {
    const parsed = sendMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid message.' });
    }

    try {
      const roomId = store.getUserRoomId(req.user.id);
      if (!roomId) {
        return res.status(403).json({ error: 'Join a private room before sending messages.' });
      }

      const memberIds = store.getRoomMemberIds(roomId);
      const partnerId = memberIds.find((id) => id !== req.user.id);
      const onlineIds = presence.getOnlineUserIds();
      const deliveredAt = partnerId && onlineIds.has(partnerId) ? new Date().toISOString() : null;

      const message = store.createMessage(req.user.id, {
        body: parsed.data.body,
        kind: parsed.data.kind,
        deliveredAt,
      });

      io.to(`room:${roomId}`).emit('chat:message', { message });
      return res.status(201).json({ message });
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message });
    }
  });

  router.post('/read', (req, res) => {
    const roomId = store.getUserRoomId(req.user.id);
    if (!roomId) {
      return res.status(403).json({ error: 'You are not inside a private room.' });
    }

    const result = store.markRoomMessagesRead(roomId, req.user.id);
    if (result.messageIds.length > 0) {
      io.to(`room:${roomId}`).emit('chat:read', {
        roomId,
        readerId: req.user.id,
        messageIds: result.messageIds,
        readAt: result.readAt,
      });
    }

    return res.json(result);
  });

  return router;
}
