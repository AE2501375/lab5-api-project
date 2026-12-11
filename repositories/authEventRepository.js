// Repository for the append-only `auth_events` security log.
const { db } = require('../config/db');

async function insert(e) {
  await db.query(
    `INSERT INTO auth_events
       (event_type, user_id, email_attempted, reason, ip_address, user_agent, http_method, path)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [e.eventType, e.userId, e.email, e.reason, e.ip, e.userAgent, e.method, e.path],
  );
}

// Failed logins for this email in the last few minutes (used for the account lockout).
async function countRecentFailures(email, minutes) {
  const [[row]] = await db.query(
    `SELECT COUNT(*) AS failures FROM auth_events
      WHERE email_attempted = ? AND event_type = 'login_failure'
        AND created_at > (UTC_TIMESTAMP(3) - INTERVAL ? MINUTE)`,
    [email, minutes],
  );
  return Number(row.failures);
}

async function list({ eventType, userId, ip }, limit, offset) {
  const where = [];
  const params = [];
  if (eventType) { where.push('event_type = ?'); params.push(eventType); }
  if (userId) { where.push('user_id = ?'); params.push(userId); }
  if (ip) { where.push('ip_address = ?'); params.push(ip); }
  const sql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [rows] = await db.query(
    `SELECT * FROM auth_events ${sql} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  );
  const [[{ total }]] = await db.query(`SELECT COUNT(*) AS total FROM auth_events ${sql}`, params);
  return { rows, total: Number(total) };
}

module.exports = { insert, countRecentFailures, list };
