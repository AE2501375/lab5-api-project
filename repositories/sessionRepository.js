// SQL for the `sessions` table. Times are stored in milliseconds.
const { db } = require('../config/db');

async function create({ id, userId, createdAt, expiresAt }) {
  await db.query(
    'INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
    [id, userId, createdAt, expiresAt],
  );
}

async function findById(id) {
  const [rows] = await db.query('SELECT id, user_id, created_at, expires_at FROM sessions WHERE id = ?', [id]);
  return rows[0] || null;
}

async function extend(id, expiresAt) {
  await db.query('UPDATE sessions SET expires_at = ? WHERE id = ?', [expiresAt, id]);
}

async function remove(id) {
  await db.query('DELETE FROM sessions WHERE id = ?', [id]);
}

// Logs a user out everywhere, optionally keeping one session.
async function removeForUser(userId, keepId = '') {
  await db.query('DELETE FROM sessions WHERE user_id = ? AND id <> ?', [userId, keepId]);
}

async function removeExpired(now) {
  await db.query('DELETE FROM sessions WHERE expires_at < ?', [now]);
}

module.exports = { create, findById, extend, remove, removeForUser, removeExpired };
