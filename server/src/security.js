import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from './config.js';

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function getAesKey() {
  return crypto.createHash('sha256').update(config.inviteEncryptionKey).digest();
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, originalHex] = storedHash.split(':');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  const originalBuf = Buffer.from(originalHex, 'hex');
  if (derivedBuf.length !== originalBuf.length) return false;
  return crypto.timingSafeEqual(derivedBuf, originalBuf);
}

export function signSessionToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
    },
    config.jwtSecret,
    { expiresIn: '14d' }
  );
}

export function verifySessionToken(token) {
  try {
    const payload = jwt.verify(token, config.jwtSecret);
    if (payload?.scope === 'vlc-bridge') return null;
    return payload;
  } catch {
    return null;
  }
}

export function generateVlcPairingCode() {
  const bytes = crypto.randomBytes(8);
  let raw = '';
  for (let i = 0; i < 8; i += 1) {
    raw += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
  }
  return `VLC-${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

export function signVlcBridgeToken({ userId, roomId, deviceId, deviceName }) {
  return jwt.sign(
    {
      sub: userId,
      roomId,
      deviceId,
      deviceName,
      scope: 'vlc-bridge',
    },
    config.jwtSecret,
    { expiresIn: '24h' }
  );
}

export function verifyVlcBridgeToken(token) {
  try {
    const payload = jwt.verify(token, config.jwtSecret);
    if (payload?.scope !== 'vlc-bridge') return null;
    return payload;
  } catch {
    return null;
  }
}

export function normalizeInviteCode(code) {
  return String(code || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

export function generateInviteCode() {
  const bytes = crypto.randomBytes(8);
  let raw = '';
  for (let i = 0; i < 8; i += 1) {
    raw += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
  }
  return `TGTH-${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

export function hashInviteCode(code) {
  const normalized = normalizeInviteCode(code);
  return crypto.createHmac('sha256', config.inviteEncryptionKey).update(normalized).digest('hex');
}

export function encryptInviteCode(code) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getAesKey(), iv);
  const encrypted = Buffer.concat([cipher.update(normalizeInviteCode(code), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptInviteCode(payload) {
  if (!payload) return null;
  try {
    const [ivHex, tagHex, dataHex] = payload.split(':');
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      getAesKey(),
      Buffer.from(ivHex, 'hex')
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}
