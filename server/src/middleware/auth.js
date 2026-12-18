import cookie from 'cookie';
import { config } from '../config.js';
import { verifySessionToken } from '../security.js';

export function extractTokenFromHeaders(headers = {}) {
  const rawCookie = headers.cookie;
  if (rawCookie) {
    const parsed = cookie.parse(rawCookie);
    if (parsed[config.cookieName]) {
      return parsed[config.cookieName];
    }
  }
  const authHeader = headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return null;
}

export function setSessionCookie(res, token) {
  res.cookie(config.cookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    maxAge: 14 * 24 * 60 * 60 * 1000,
    path: '/',
  });
}

export function clearSessionCookie(res) {
  res.clearCookie(config.cookieName, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    path: '/',
  });
}

export function createAuthMiddleware(store) {
  return function requireAuth(req, res, next) {
    const token = extractTokenFromHeaders(req.headers);
    if (!token) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    const payload = verifySessionToken(token);
    if (!payload?.sub) {
      return res.status(401).json({ error: 'Invalid or expired session.' });
    }
    const user = store.findUserById(payload.sub);
    if (!user) {
      return res.status(401).json({ error: 'Account no longer exists.' });
    }
    req.user = user;
    return next();
  };
}
