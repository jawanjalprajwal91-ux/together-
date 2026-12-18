import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';
import {
  decryptInviteCode,
  encryptInviteCode,
  generateInviteCode,
  hashInviteCode,
} from './security.js';

export function createDatabase(dbPath = config.dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      avatar_color TEXT NOT NULL DEFAULT '#ec4899',
      avatar_emoji TEXT NOT NULL DEFAULT '🌙',
      bio TEXT NOT NULL DEFAULT '',
      notify_chat INTEGER NOT NULL DEFAULT 1,
      notify_sound INTEGER NOT NULL DEFAULT 1,
      last_seen_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      created_by TEXT NOT NULL REFERENCES users(id),
      together_since TEXT,
      invite_hash TEXT,
      invite_enc TEXT,
      invite_revoked_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS room_members (
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('host', 'partner')),
      joined_at TEXT NOT NULL,
      PRIMARY KEY (room_id, user_id)
    );

    CREATE INDEX IF NOT EXISTS idx_rooms_invite_hash ON rooms(invite_hash);
    CREATE INDEX IF NOT EXISTS idx_room_members_room_id ON room_members(room_id);

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL DEFAULT 'text' CHECK (kind IN ('text', 'goodnight')),
      body TEXT NOT NULL,
      created_at TEXT NOT NULL,
      delivered_at TEXT,
      read_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_messages_room_created ON messages(room_id, created_at);

    CREATE TABLE IF NOT EXISTS room_playback (
      room_id TEXT PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT '',
      source_type TEXT NOT NULL DEFAULT 'url' CHECK (source_type IN ('url', 'local', 'watchparty', 'vlc')),
      media_url TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'idle' CHECK (status IN ('idle', 'playing', 'paused')),
      position_sec REAL NOT NULL DEFAULT 0,
      duration_sec REAL NOT NULL DEFAULT 0,
      playback_rate REAL NOT NULL DEFAULT 1,
      updated_by TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS special_dates (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      event_date TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Anniversary',
      recurring INTEGER NOT NULL DEFAULT 1,
      created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS favorite_movies (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      genre TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      watched INTEGER NOT NULL DEFAULT 0,
      added_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS movie_history (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      source_type TEXT NOT NULL DEFAULT 'url',
      duration_sec REAL NOT NULL DEFAULT 0,
      rating INTEGER,
      note TEXT NOT NULL DEFAULT '',
      watched_at TEXT NOT NULL,
      logged_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS memories (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      memory_date TEXT NOT NULL,
      mood_emoji TEXT NOT NULL DEFAULT '💜',
      story TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL
    );
  `);

  function runTransaction(fn) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      db.exec('COMMIT;');
      return result;
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // Ignore rollback failure when transaction already ended
      }
      throw err;
    }
  }

  function sanitizeUser(row) {
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      avatarColor: row.avatar_color,
      avatarEmoji: row.avatar_emoji,
      bio: row.bio,
      notifyChat: Boolean(row.notify_chat),
      notifySound: Boolean(row.notify_sound),
      lastSeenAt: row.last_seen_at,
      createdAt: row.created_at,
    };
  }

  function findUserByEmail(email) {
    return db
      .prepare('SELECT * FROM users WHERE lower(email) = lower(?)')
      .get(String(email).trim());
  }

  function findUserById(id) {
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    return sanitizeUser(row);
  }

  function createUser({ email, name, passwordHash, avatarColor = '#ec4899', avatarEmoji = '🌙' }) {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO users (id, email, name, password_hash, avatar_color, avatar_emoji, last_seen_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, email.trim().toLowerCase(), name.trim(), passwordHash, avatarColor, avatarEmoji, now, now);
    return findUserById(id);
  }

  function updateUserProfile(userId, updates) {
    const current = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!current) return null;

    const nextName = updates.name !== undefined ? updates.name.trim() : current.name;
    const nextColor = updates.avatarColor !== undefined ? updates.avatarColor : current.avatar_color;
    const nextEmoji = updates.avatarEmoji !== undefined ? updates.avatarEmoji : current.avatar_emoji;
    const nextBio = updates.bio !== undefined ? updates.bio.trim() : current.bio;
    const nextNotifyChat =
      updates.notifyChat !== undefined ? (updates.notifyChat ? 1 : 0) : current.notify_chat;
    const nextNotifySound =
      updates.notifySound !== undefined ? (updates.notifySound ? 1 : 0) : current.notify_sound;

    db.prepare(
      `UPDATE users
       SET name = ?, avatar_color = ?, avatar_emoji = ?, bio = ?, notify_chat = ?, notify_sound = ?
       WHERE id = ?`
    ).run(nextName, nextColor, nextEmoji, nextBio, nextNotifyChat, nextNotifySound, userId);

    return findUserById(userId);
  }

  function touchUserLastSeen(userId) {
    db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(new Date().toISOString(), userId);
  }

  function getRoomSnapshotForUser(userId, onlineUserIds = new Set()) {
    const membership = db
      .prepare('SELECT room_id, role, joined_at FROM room_members WHERE user_id = ?')
      .get(userId);

    if (!membership) return null;

    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(membership.room_id);
    if (!room) return null;

    const memberRows = db
      .prepare(
        `SELECT rm.role, rm.joined_at, u.id, u.name, u.avatar_color, u.avatar_emoji, u.bio, u.last_seen_at
         FROM room_members rm
         JOIN users u ON u.id = rm.user_id
         WHERE rm.room_id = ?
         ORDER BY CASE WHEN rm.role = 'host' THEN 0 ELSE 1 END, rm.joined_at ASC`
      )
      .all(room.id);

    const members = memberRows.map((m) => ({
      id: m.id,
      name: m.name,
      role: m.role,
      avatarColor: m.avatar_color,
      avatarEmoji: m.avatar_emoji,
      bio: m.bio,
      joinedAt: m.joined_at,
      lastSeenAt: m.last_seen_at,
      isOnline: onlineUserIds.has(m.id),
      isSelf: m.id === userId,
    }));

    return {
      id: room.id,
      name: room.name,
      togetherSince: room.together_since,
      createdAt: room.created_at,
      myRole: membership.role,
      memberCount: members.length,
      maxMembers: config.maxRoomMembers,
      hasActiveInvite: Boolean(room.invite_hash),
      inviteCode: room.invite_enc ? decryptInviteCode(room.invite_enc) : null,
      inviteRevokedAt: room.invite_revoked_at,
      members,
    };
  }

  function createPrivateRoom(userId, { name, togetherSince = null }) {
    return runTransaction(() => {
      const existing = db.prepare('SELECT room_id FROM room_members WHERE user_id = ?').get(userId);
      if (existing) {
        const err = new Error('You are already connected to a private room. Disconnect first to create a new one.');
        err.status = 409;
        throw err;
      }

      const roomId = crypto.randomUUID();
      const now = new Date().toISOString();
      const inviteCode = generateInviteCode();
      const inviteHash = hashInviteCode(inviteCode);
      const inviteEnc = encryptInviteCode(inviteCode);

      db.prepare(
        `INSERT INTO rooms (id, name, created_by, together_since, invite_hash, invite_enc, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(roomId, name.trim(), userId, togetherSince || null, inviteHash, inviteEnc, now);

      db.prepare(
        `INSERT INTO room_members (room_id, user_id, role, joined_at)
         VALUES (?, ?, 'host', ?)`
      ).run(roomId, userId, now);

      return roomId;
    });
  }

  function joinRoomWithInvite(userId, rawInviteCode) {
    return runTransaction(() => {
      const existingMembership = db
        .prepare('SELECT room_id FROM room_members WHERE user_id = ?')
        .get(userId);

      const codeHash = hashInviteCode(rawInviteCode);
      const room = db
        .prepare('SELECT * FROM rooms WHERE invite_hash = ? AND invite_hash IS NOT NULL')
        .get(codeHash);

      if (!room) {
        const err = new Error('Invalid or revoked invitation code.');
        err.status = 403;
        throw err;
      }

      if (existingMembership) {
        if (existingMembership.room_id === room.id) {
          return room.id;
        }
        const err = new Error('You are already in another private room. Leave that room first.');
        err.status = 409;
        throw err;
      }

      const { count } = db
        .prepare('SELECT COUNT(*) AS count FROM room_members WHERE room_id = ?')
        .get(room.id);

      if (count >= config.maxRoomMembers) {
        const err = new Error('This private room already has 2 members and is locked.');
        err.status = 403;
        throw err;
      }

      db.prepare(
        `INSERT INTO room_members (room_id, user_id, role, joined_at)
         VALUES (?, ?, 'partner', ?)`
      ).run(room.id, userId, new Date().toISOString());

      return room.id;
    });
  }

  function revokeRoomInvite(userId) {
    return runTransaction(() => {
      const membership = db
        .prepare('SELECT room_id FROM room_members WHERE user_id = ?')
        .get(userId);
      if (!membership) {
        const err = new Error('You are not inside a private room.');
        err.status = 404;
        throw err;
      }

      db.prepare(
        `UPDATE rooms
         SET invite_hash = NULL, invite_enc = NULL, invite_revoked_at = ?
         WHERE id = ?`
      ).run(new Date().toISOString(), membership.room_id);

      return membership.room_id;
    });
  }

  function regenerateRoomInvite(userId) {
    return runTransaction(() => {
      const membership = db
        .prepare('SELECT room_id FROM room_members WHERE user_id = ?')
        .get(userId);
      if (!membership) {
        const err = new Error('You are not inside a private room.');
        err.status = 404;
        throw err;
      }

      const { count } = db
        .prepare('SELECT COUNT(*) AS count FROM room_members WHERE room_id = ?')
        .get(membership.room_id);

      if (count >= config.maxRoomMembers) {
        const err = new Error('Your private room already has 2/2 members. No new invitation is needed.');
        err.status = 409;
        throw err;
      }

      const inviteCode = generateInviteCode();
      db.prepare(
        `UPDATE rooms
         SET invite_hash = ?, invite_enc = ?, invite_revoked_at = NULL
         WHERE id = ?`
      ).run(hashInviteCode(inviteCode), encryptInviteCode(inviteCode), membership.room_id);

      return membership.room_id;
    });
  }

  function updateRoomSettings(userId, { name, togetherSince }) {
    return runTransaction(() => {
      const membership = db
        .prepare('SELECT room_id FROM room_members WHERE user_id = ?')
        .get(userId);
      if (!membership) {
        const err = new Error('You are not inside a private room.');
        err.status = 404;
        throw err;
      }

      const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(membership.room_id);
      const nextName = name !== undefined ? name.trim() : room.name;
      const nextTogetherSince = togetherSince !== undefined ? (togetherSince || null) : room.together_since;

      db.prepare('UPDATE rooms SET name = ?, together_since = ? WHERE id = ?').run(
        nextName,
        nextTogetherSince,
        room.id
      );

      return room.id;
    });
  }

  function leaveRoom(userId) {
    return runTransaction(() => {
      const membership = db
        .prepare('SELECT room_id, role FROM room_members WHERE user_id = ?')
        .get(userId);
      if (!membership) {
        return { previousRoomId: null, remainingMemberIds: [] };
      }

      db.prepare('DELETE FROM room_members WHERE user_id = ?').run(userId);

      const remaining = db
        .prepare('SELECT user_id FROM room_members WHERE room_id = ?')
        .all(membership.room_id);

      if (remaining.length === 0) {
        db.prepare('DELETE FROM rooms WHERE id = ?').run(membership.room_id);
      } else if (membership.role === 'host') {
        db.prepare("UPDATE room_members SET role = 'host' WHERE room_id = ? AND user_id = ?").run(
          membership.room_id,
          remaining[0].user_id
        );
      }

      return {
        previousRoomId: membership.room_id,
        remainingMemberIds: remaining.map((r) => r.user_id),
      };
    });
  }

  function getUserRoomId(userId) {
    const row = db.prepare('SELECT room_id FROM room_members WHERE user_id = ?').get(userId);
    return row ? row.room_id : null;
  }

  function getRoomMemberIds(roomId) {
    return db
      .prepare('SELECT user_id FROM room_members WHERE room_id = ?')
      .all(roomId)
      .map((r) => r.user_id);
  }

  function sanitizeMessage(row) {
    if (!row) return null;
    return {
      id: row.id,
      roomId: row.room_id,
      senderId: row.sender_id,
      kind: row.kind,
      body: row.body,
      createdAt: row.created_at,
      deliveredAt: row.delivered_at || null,
      readAt: row.read_at || null,
    };
  }

  function createMessage(userId, { body, kind = 'text', deliveredAt = null }) {
    const roomId = getUserRoomId(userId);
    if (!roomId) {
      const err = new Error('Join a private room before sending messages.');
      err.status = 403;
      throw err;
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO messages (id, room_id, sender_id, kind, body, created_at, delivered_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, roomId, userId, kind, body, now, deliveredAt);

    const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
    return sanitizeMessage(row);
  }

  function listMessagesForUser(userId, { limit = 150 } = {}) {
    const roomId = getUserRoomId(userId);
    if (!roomId) {
      const err = new Error('You are not inside a private room.');
      err.status = 403;
      throw err;
    }

    const rows = db
      .prepare(
        `SELECT * FROM (
           SELECT rowid, * FROM messages
           WHERE room_id = ?
           ORDER BY created_at DESC, rowid DESC
           LIMIT ?
         )
         ORDER BY created_at ASC, rowid ASC`
      )
      .all(roomId, limit);

    const unreadRow = db
      .prepare(
        `SELECT COUNT(*) AS count FROM messages
         WHERE room_id = ? AND sender_id != ? AND read_at IS NULL`
      )
      .get(roomId, userId);

    return {
      roomId,
      messages: rows.map(sanitizeMessage),
      unreadCount: unreadRow?.count || 0,
    };
  }

  function markRoomMessagesDelivered(roomId, recipientUserId) {
    if (!roomId) return { messageIds: [], deliveredAt: null };
    return runTransaction(() => {
      const pending = db
        .prepare(
          `SELECT id FROM messages
           WHERE room_id = ? AND sender_id != ? AND delivered_at IS NULL`
        )
        .all(roomId, recipientUserId);

      if (pending.length === 0) {
        return { messageIds: [], deliveredAt: null };
      }

      const deliveredAt = new Date().toISOString();
      db.prepare(
        `UPDATE messages
         SET delivered_at = ?
         WHERE room_id = ? AND sender_id != ? AND delivered_at IS NULL`
      ).run(deliveredAt, roomId, recipientUserId);

      return {
        messageIds: pending.map((r) => r.id),
        deliveredAt,
      };
    });
  }

  function markRoomMessagesRead(roomId, readerUserId) {
    if (!roomId) return { messageIds: [], readAt: null };
    return runTransaction(() => {
      const pending = db
        .prepare(
          `SELECT id FROM messages
           WHERE room_id = ? AND sender_id != ? AND read_at IS NULL`
        )
        .all(roomId, readerUserId);

      if (pending.length === 0) {
        return { messageIds: [], readAt: null };
      }

      const readAt = new Date().toISOString();
      db.prepare(
        `UPDATE messages
         SET delivered_at = COALESCE(delivered_at, ?), read_at = ?
         WHERE room_id = ? AND sender_id != ? AND read_at IS NULL`
      ).run(readAt, readAt, roomId, readerUserId);

      return {
        messageIds: pending.map((r) => r.id),
        readAt,
      };
    });
  }

  function requireUserRoomId(userId) {
    const roomId = getUserRoomId(userId);
    if (!roomId) {
      const err = new Error('Join a private room first.');
      err.status = 403;
      throw err;
    }
    return roomId;
  }

  function sanitizePlayback(row, roomId) {
    if (!row) {
      return {
        roomId,
        title: '',
        sourceType: 'url',
        mediaUrl: '',
        status: 'idle',
        positionSec: 0,
        durationSec: 0,
        playbackRate: 1,
        updatedBy: null,
        updatedAt: null,
      };
    }
    return {
      roomId: row.room_id,
      title: row.title,
      sourceType: row.source_type,
      mediaUrl: row.media_url,
      status: row.status,
      positionSec: Number(row.position_sec || 0),
      durationSec: Number(row.duration_sec || 0),
      playbackRate: Number(row.playback_rate || 1),
      updatedBy: row.updated_by || null,
      updatedAt: row.updated_at,
    };
  }

  function getRoomPlayback(roomId) {
    const row = db.prepare('SELECT * FROM room_playback WHERE room_id = ?').get(roomId);
    return sanitizePlayback(row, roomId);
  }

  function upsertRoomPlayback(roomId, userId, patch) {
    const current = getRoomPlayback(roomId);
    const now = new Date().toISOString();
    const next = {
      title: patch.title !== undefined ? String(patch.title).trim().slice(0, 140) : current.title,
      sourceType: patch.sourceType !== undefined ? patch.sourceType : current.sourceType,
      mediaUrl: patch.mediaUrl !== undefined ? String(patch.mediaUrl).trim().slice(0, 1000) : current.mediaUrl,
      status: patch.status !== undefined ? patch.status : current.status,
      positionSec: patch.positionSec !== undefined ? Math.max(0, Number(patch.positionSec) || 0) : current.positionSec,
      durationSec: patch.durationSec !== undefined ? Math.max(0, Number(patch.durationSec) || 0) : current.durationSec,
      playbackRate: patch.playbackRate !== undefined ? Math.max(0.25, Math.min(4, Number(patch.playbackRate) || 1)) : current.playbackRate,
    };

    db.prepare(
      `INSERT INTO room_playback (room_id, title, source_type, media_url, status, position_sec, duration_sec, playback_rate, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(room_id) DO UPDATE SET
         title = excluded.title,
         source_type = excluded.source_type,
         media_url = excluded.media_url,
         status = excluded.status,
         position_sec = excluded.position_sec,
         duration_sec = excluded.duration_sec,
         playback_rate = excluded.playback_rate,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`
    ).run(
      roomId,
      next.title,
      next.sourceType,
      next.mediaUrl,
      next.status,
      next.positionSec,
      next.durationSec,
      next.playbackRate,
      userId,
      now
    );

    return getRoomPlayback(roomId);
  }

  function listExtrasForUser(userId) {
    const roomId = requireUserRoomId(userId);

    const specialDates = db
      .prepare('SELECT * FROM special_dates WHERE room_id = ? ORDER BY event_date ASC, rowid ASC')
      .all(roomId)
      .map((r) => ({
        id: r.id,
        title: r.title,
        eventDate: r.event_date,
        category: r.category,
        recurring: Boolean(r.recurring),
        createdAt: r.created_at,
      }));

    const favoriteMovies = db
      .prepare('SELECT * FROM favorite_movies WHERE room_id = ? ORDER BY watched ASC, created_at DESC, rowid DESC')
      .all(roomId)
      .map((r) => ({
        id: r.id,
        title: r.title,
        genre: r.genre,
        note: r.note,
        watched: Boolean(r.watched),
        createdAt: r.created_at,
      }));

    const movieHistory = db
      .prepare('SELECT * FROM movie_history WHERE room_id = ? ORDER BY watched_at DESC, rowid DESC LIMIT 100')
      .all(roomId)
      .map((r) => ({
        id: r.id,
        title: r.title,
        sourceType: r.source_type,
        durationSec: Number(r.duration_sec || 0),
        rating: r.rating,
        note: r.note,
        watchedAt: r.watched_at,
      }));

    const memories = db
      .prepare('SELECT * FROM memories WHERE room_id = ? ORDER BY memory_date DESC, rowid DESC LIMIT 100')
      .all(roomId)
      .map((r) => ({
        id: r.id,
        title: r.title,
        memoryDate: r.memory_date,
        moodEmoji: r.mood_emoji,
        story: r.story,
        createdAt: r.created_at,
      }));

    return { roomId, specialDates, favoriteMovies, movieHistory, memories };
  }

  function addSpecialDate(userId, { title, eventDate, category = 'Anniversary', recurring = true }) {
    const roomId = requireUserRoomId(userId);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO special_dates (id, room_id, title, event_date, category, recurring, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, roomId, title.trim(), eventDate, category.trim(), recurring ? 1 : 0, userId, now);
    return roomId;
  }

  function deleteSpecialDate(userId, id) {
    const roomId = requireUserRoomId(userId);
    db.prepare('DELETE FROM special_dates WHERE id = ? AND room_id = ?').run(id, roomId);
    return roomId;
  }

  function addFavoriteMovie(userId, { title, genre = '', note = '' }) {
    const roomId = requireUserRoomId(userId);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO favorite_movies (id, room_id, title, genre, note, watched, added_by, created_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(id, roomId, title.trim(), genre.trim(), note.trim(), userId, now);
    return roomId;
  }

  function toggleFavoriteMovie(userId, id, watched) {
    const roomId = requireUserRoomId(userId);
    db.prepare('UPDATE favorite_movies SET watched = ? WHERE id = ? AND room_id = ?').run(
      watched ? 1 : 0,
      id,
      roomId
    );
    return roomId;
  }

  function deleteFavoriteMovie(userId, id) {
    const roomId = requireUserRoomId(userId);
    db.prepare('DELETE FROM favorite_movies WHERE id = ? AND room_id = ?').run(id, roomId);
    return roomId;
  }

  function addMovieHistory(userId, { title, sourceType = 'url', durationSec = 0, rating = null, note = '' }) {
    const roomId = requireUserRoomId(userId);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO movie_history (id, room_id, title, source_type, duration_sec, rating, note, watched_at, logged_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, roomId, title.trim(), sourceType, Number(durationSec) || 0, rating, note.trim(), now, userId);
    return roomId;
  }

  function deleteMovieHistory(userId, id) {
    const roomId = requireUserRoomId(userId);
    db.prepare('DELETE FROM movie_history WHERE id = ? AND room_id = ?').run(id, roomId);
    return roomId;
  }

  function addMemory(userId, { title, memoryDate, moodEmoji = '💜', story = '' }) {
    const roomId = requireUserRoomId(userId);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO memories (id, room_id, title, memory_date, mood_emoji, story, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, roomId, title.trim(), memoryDate, moodEmoji, story.trim(), userId, now);
    return roomId;
  }

  function deleteMemory(userId, id) {
    const roomId = requireUserRoomId(userId);
    db.prepare('DELETE FROM memories WHERE id = ? AND room_id = ?').run(id, roomId);
    return roomId;
  }

  return {
    db,
    findUserByEmail,
    findUserById,
    createUser,
    updateUserProfile,
    touchUserLastSeen,
    getRoomSnapshotForUser,
    createPrivateRoom,
    joinRoomWithInvite,
    revokeRoomInvite,
    regenerateRoomInvite,
    updateRoomSettings,
    leaveRoom,
    getUserRoomId,
    getRoomMemberIds,
    createMessage,
    listMessagesForUser,
    markRoomMessagesDelivered,
    markRoomMessagesRead,
    getRoomPlayback,
    upsertRoomPlayback,
    listExtrasForUser,
    addSpecialDate,
    deleteSpecialDate,
    addFavoriteMovie,
    toggleFavoriteMovie,
    deleteFavoriteMovie,
    addMovieHistory,
    deleteMovieHistory,
    addMemory,
    deleteMemory,
  };
}
