import express from 'express';
import { z } from 'zod';
import { clearSessionCookie, setSessionCookie } from '../middleware/auth.js';
import { hashPassword, signSessionToken, verifyPassword } from '../security.js';

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters.').max(40),
  email: z.string().trim().email('Please enter a valid email address.').max(120),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(128),
  avatarColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  avatarEmoji: z.string().min(1).max(8).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.'),
  password: z.string().min(1, 'Password is required.'),
});

const profileSchema = z.object({
  name: z.string().trim().min(2).max(40).optional(),
  avatarColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  avatarEmoji: z.string().min(1).max(8).optional(),
  bio: z.string().trim().max(140).optional(),
  notifyChat: z.boolean().optional(),
  notifySound: z.boolean().optional(),
});

export function createAuthRouter({ store, requireAuth, presence }) {
  const router = express.Router();

  router.post('/register', (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid input.' });
    }

    const { name, email, password, avatarColor, avatarEmoji } = parsed.data;
    const existing = store.findUserByEmail(email);
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const passwordHash = hashPassword(password);
    const user = store.createUser({ email, name, passwordHash, avatarColor, avatarEmoji });
    const token = signSessionToken(user);
    setSessionCookie(res, token);

    const isTokenClient =
      req.headers['x-together-platform'] === 'capacitor' ||
      req.headers['x-together-platform'] === 'remote-client';
    return res.status(201).json(isTokenClient ? { user, nativeToken: token } : { user });
  });

  router.post('/login', (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid credentials.' });
    }

    const { email, password } = parsed.data;
    const userRow = store.findUserByEmail(email);
    if (!userRow || !verifyPassword(password, userRow.password_hash)) {
      return res.status(401).json({ error: 'Incorrect email or password.' });
    }

    store.touchUserLastSeen(userRow.id);
    const user = store.findUserById(userRow.id);
    const token = signSessionToken(user);
    setSessionCookie(res, token);

    const isTokenClient =
      req.headers['x-together-platform'] === 'capacitor' ||
      req.headers['x-together-platform'] === 'remote-client';
    return res.json(isTokenClient ? { user, nativeToken: token } : { user });
  });

  router.post('/logout', (_req, res) => {
    clearSessionCookie(res);
    return res.json({ ok: true });
  });

  router.get('/me', requireAuth, (req, res) => {
    const room = store.getRoomSnapshotForUser(req.user.id, presence.getOnlineUserIds());
    return res.json({ user: req.user, room });
  });

  router.patch('/profile', requireAuth, (req, res) => {
    const parsed = profileSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile update.' });
    }

    const updatedUser = store.updateUserProfile(req.user.id, parsed.data);
    const roomId = store.getUserRoomId(req.user.id);
    if (roomId) {
      presence.broadcastRoomUpdate(roomId);
    }

    return res.json({
      user: updatedUser,
      room: store.getRoomSnapshotForUser(req.user.id, presence.getOnlineUserIds()),
    });
  });

  return router;
}
