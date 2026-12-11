// Login sessions. The cookie holds a signed JWT, and every JWT must also match
// a row in the `sessions` table. Deleting the row makes the token useless at
// once, which a plain JWT cannot do.
const crypto = require('crypto');
const config = require('../config/env');
const sessionRepository = require('../repositories/sessionRepository');
const { signToken, readToken } = require('../utils/token');

const idleMs = () => config.session.idleMinutes * 60 * 1000;
const absoluteMs = () => config.session.absoluteHours * 60 * 60 * 1000;

// Starts a new session and returns the token to put in the cookie.
async function start(userId) {
  const now = Date.now();
  const id = crypto.randomBytes(32).toString('hex');
  await sessionRepository.removeExpired(now);
  await sessionRepository.create({ id, userId, createdAt: now, expiresAt: now + idleMs() });
  return signToken(id, userId);
}

// Checks a token. Returns { session } when valid, otherwise { error }.
async function check(token) {
  const data = readToken(token);
  if (!data) return { error: 'invalid' };

  const row = await sessionRepository.findById(data.sid);
  if (!row || row.user_id !== data.id) return { error: 'invalid' };

  const now = Date.now();
  if (now > Number(row.expires_at)) {
    await sessionRepository.remove(row.id);
    return { error: 'idle_timeout', userId: row.user_id };
  }
  if (now - Number(row.created_at) > absoluteMs()) {
    await sessionRepository.remove(row.id);
    return { error: 'absolute_timeout', userId: row.user_id };
  }
  return { session: { id: row.id, userId: row.user_id } };
}

// Pushes the idle timeout forward and returns a fresh token.
async function renew(session) {
  await sessionRepository.extend(session.id, Date.now() + idleMs());
  return signToken(session.id, session.userId);
}

module.exports = {
  start,
  check,
  renew,
  end: sessionRepository.remove,
  endAllForUser: sessionRepository.removeForUser,
};
