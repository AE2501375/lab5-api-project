process.env.NODE_ENV = 'test';
process.env.LOGIN_MAX_PER_MINUTE = '30';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');

execFileSync(process.execPath, [path.join(__dirname, '..', 'database', 'setup.js'), '--reset'], { stdio: 'inherit' });

const { db } = require('../config/db');
const { createServer } = require('../server');
const { acceptKey } = require('../utils/websocket');

let server;
let base;
const ADMIN = { email: process.env.ADMIN_EMAIL.toLowerCase(), password: process.env.ADMIN_PASSWORD };
const SARA = { fullName: 'Sara Ali', email: 'sara.ali@example.com', password: 'correct horse battery 42' };
const OMAR = { fullName: 'Omar Nabil', email: 'omar.nabil@example.com', password: 'blue window garden 77' };
const state = {};

async function call(method, url, { body, cookie, headers = {} } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  const setCookies = res.headers.getSetCookie();
  return { status: res.status, body: text ? JSON.parse(text) : null, setCookies, headers: res.headers };
}

async function login(creds) {
  const res = await call('POST', '/api/auth/login', { body: { email: creds.email, password: creds.password } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const raw = res.setCookies.find((c) => c.startsWith('fmu.token='));
  return { res, raw, cookie: raw.split(';')[0] };
}

before(async () => {
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await db.end();
});

test('health check', async () => {
  const res = await call('GET', '/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-powered-by'), null);
  assert.ok(res.headers.get('content-security-policy'));
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
});

test('signup rejects invalid input with field details', async () => {
  const res = await call('POST', '/api/auth/signup', { body: { fullName: 'S', email: 'not-an-email', password: 'short1' } });
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'VALIDATION_ERROR');
  const fields = res.body.error.details.map((d) => d.field).sort();
  assert.deepEqual(fields, ['email', 'fullName']);

  const weak = await call('POST', '/api/auth/signup', { body: { ...SARA, password: 'onlyletterspassword' } });
  assert.equal(weak.status, 400);
  assert.equal(weak.body.error.details[0].field, 'password');
});

test('signup creates a resident, ignores a client-sent role, never returns the hash', async () => {
  const res = await call('POST', '/api/auth/signup', { body: { ...SARA, email: '  Sara.Ali@Example.com ', role: 'admin' } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.role, 'resident');
  assert.equal(res.body.email, SARA.email);
  assert.equal(res.body.unit, null);
  assert.ok(!JSON.stringify(res.body).includes('$2b$'));
  assert.equal(res.setCookies.length, 0, 'signup does not start a session');
  state.saraId = res.body.id;

  const [[row]] = await db.query('SELECT password_hash FROM users WHERE id = ?', [state.saraId]);
  assert.match(row.password_hash, /^\$2b\$12\$/);
  assert.ok(!row.password_hash.includes(SARA.password));

  const omar = await call('POST', '/api/auth/signup', { body: OMAR });
  assert.equal(omar.status, 201);
  state.omarId = omar.body.id;
});

test('duplicate email -> 409', async () => {
  const res = await call('POST', '/api/auth/signup', { body: SARA });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'EMAIL_TAKEN');
});

test('wrong password and unknown email return the same 401', async () => {
  const a = await call('POST', '/api/auth/login', { body: { email: SARA.email, password: 'wrong password 1' } });
  const b = await call('POST', '/api/auth/login', { body: { email: 'nobody@example.com', password: 'wrong password 1' } });
  assert.equal(a.status, 401);
  assert.equal(b.status, 401);
  assert.deepEqual(a.body, b.body);
});

test('SQL injection in login is rejected by validation and harmless anyway', async () => {
  const res = await call('POST', '/api/auth/login', { body: { email: "' OR '1'='1' -- ", password: "' OR '1'='1" } });
  assert.equal(res.status, 400);
  const res2 = await call('POST', '/api/auth/login', { body: { email: "x'or'1'='1@a.com", password: 'anything 123' } });
  assert.equal(res2.status, 401);
});

test('login sets an HttpOnly SameSite JWT cookie and a new session on every login', async () => {
  const first = await login(SARA);
  assert.match(first.raw, /HttpOnly/i);
  assert.match(first.raw, /SameSite=Lax/i);
  assert.match(first.raw, /Path=\//);
  assert.match(first.raw, /Expires=/i);
  const claims = jwt.decode(first.cookie.split('=')[1]);
  assert.deepEqual(Object.keys(claims).sort(), ['exp', 'iat', 'id', 'sid'], 'token holds no email, role or password');
  assert.equal(first.res.body.role, 'resident');
  assert.ok(!('passwordHash' in first.res.body));
  const second = await login(SARA);
  assert.notEqual(first.cookie, second.cookie, 'new session id on every login');
  state.sara = second.cookie;
  state.omar = (await login(OMAR)).cookie;
  state.admin = (await login(ADMIN)).cookie;
});

test('protected routes need a valid session (401) and the right role (403)', async () => {
  assert.equal((await call('GET', '/api/users/me')).status, 401);
  assert.equal((await call('GET', '/api/users/me', { cookie: 'fmu.token=forged.token.value' })).status, 401);
  const unsigned = jwt.sign({ sid: 'x', id: 1 }, 'a-different-secret-that-is-long-enough-123');
  assert.equal((await call('GET', '/api/users/me', { cookie: `fmu.token=${unsigned}` })).status, 401);
  const noneAlg = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from('{"sid":"x","id":1}').toString('base64url')}.`;
  assert.equal((await call('GET', '/api/users/me', { cookie: `fmu.token=${noneAlg}` })).status, 401);
  const me = await call('GET', '/api/users/me', { cookie: state.sara });
  assert.equal(me.status, 200);
  assert.equal(me.body.email, SARA.email);

  const denied = await call('GET', '/api/units', { cookie: state.sara });
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error.code, 'FORBIDDEN');
});

test('CSRF guard: foreign Origin -> 403, non-JSON body -> 415', async () => {
  const evil = await call('POST', '/api/requests', {
    cookie: state.sara, headers: { Origin: 'https://evil.example' }, body: { category: 'other', description: 'cross site attack' },
  });
  assert.equal(evil.status, 403);
  const form = await fetch(`${base}/api/requests`, {
    method: 'POST', headers: { Cookie: state.sara, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'category=other&description=form+post+attack',
  });
  assert.equal(form.status, 415);
});

test('UC-1 extension: resident without a unit cannot create a request (409)', async () => {
  const res = await call('POST', '/api/requests', {
    cookie: state.sara, body: { category: 'plumbing', description: 'Kitchen sink is leaking.' },
  });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'NO_UNIT_ASSIGNED');
});

test('admin assigns units to residents', async () => {
  const units = await call('GET', '/api/units', { cookie: state.admin });
  const b204 = units.body.items.find((u) => u.unitNumber === 'B-204');
  const a101 = units.body.items.find((u) => u.unitNumber === 'A-101');
  state.unitId = b204.id;
  const res = await call('PUT', `/api/residents/${state.saraId}/unit`, { cookie: state.admin, body: { unitId: b204.id } });
  assert.equal(res.status, 200);
  assert.equal(res.body.unit.unitNumber, 'B-204');
  await call('PUT', `/api/residents/${state.omarId}/unit`, { cookie: state.admin, body: { unitId: a101.id } });
});

test('UC-1 validation errors', async () => {
  const res = await call('POST', '/api/requests', {
    cookie: state.sara, body: { category: 'roof', description: 'short', priority: 'urgent' },
  });
  assert.equal(res.status, 400);
  assert.deepEqual(res.body.error.details.map((d) => d.field).sort(), ['category', 'description', 'priority']);
  const bad = await call('POST', '/api/requests', { cookie: state.sara, body: '{"category": "plumb' });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'INVALID_JSON');
});

test('UC-1 main flow: resident creates a request; server sets resident, unit and status', async () => {
  const res = await call('POST', '/api/requests', {
    cookie: state.sara,
    body: {
      category: 'plumbing', description: 'Kitchen sink is leaking under the cabinet.', priority: 'high',
      status: 'done', residentId: state.omarId, unitId: 999,
    },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.status, 'open');
  assert.equal(res.body.resident.id, state.saraId);
  assert.equal(res.body.unit.unitNumber, 'B-204');
  assert.equal(res.body.priority, 'high');
  assert.match(res.body.createdAt, /Z$/);
  state.requestId = res.body.id;

  const list = await call('GET', '/api/requests', { cookie: state.sara });
  assert.equal(list.body.items.length, 1);
  assert.equal(list.body.pagination.totalItems, 1);
});

test('UC-1: admin cannot create a request; other residents cannot see it (404)', async () => {
  const asAdmin = await call('POST', '/api/requests', {
    cookie: state.admin, body: { category: 'other', description: 'Admin should not do this.' },
  });
  assert.equal(asAdmin.status, 403);
  const asOmar = await call('GET', `/api/requests/${state.requestId}`, { cookie: state.omar });
  assert.equal(asOmar.status, 404);
  const omarList = await call('GET', '/api/requests', { cookie: state.omar });
  assert.equal(omarList.body.items.length, 0);
  const omarCancel = await call('POST', `/api/requests/${state.requestId}/cancel`, { cookie: state.omar });
  assert.equal(omarCancel.status, 404);
});

test('UC-2: resident cannot change status (403)', async () => {
  const res = await call('PATCH', `/api/requests/${state.requestId}/status`, {
    cookie: state.sara, body: { status: 'in_progress' },
  });
  assert.equal(res.status, 403);
});

test('UC-2: disallowed transition open -> done is rejected (409) and nothing changes', async () => {
  const res = await call('PATCH', `/api/requests/${state.requestId}/status`, { cookie: state.admin, body: { status: 'done' } });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'INVALID_STATUS_TRANSITION');
  const [[row]] = await db.query('SELECT status FROM requests WHERE id = ?', [state.requestId]);
  assert.equal(row.status, 'open');
});

function openSocket(cookie) {
  const url = base.replace('http', 'ws') + '/ws';
  const ws = new WebSocket(url, { headers: cookie ? { Cookie: cookie } : {} });
  return new Promise((resolve, reject) => {
    ws.onopen = () => resolve(ws);
    ws.onerror = () => reject(new Error('refused'));
  });
}

test('UC-2 main flow: status + note + notification in one transaction, pushed over WebSocket', async () => {
  const socket = await openSocket(state.sara);
  const pushed = new Promise((resolve) => { socket.onmessage = (m) => resolve(JSON.parse(m.data)); });

  const res = await call('PATCH', `/api/requests/${state.requestId}/status`, {
    cookie: state.admin, body: { status: 'in_progress', note: 'Plumber will visit tomorrow morning.' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.status, 'in_progress');

  const message = await pushed;
  assert.equal(message.event, 'notification:new');
  assert.equal(message.data.requestId, state.requestId);
  assert.equal(message.data.statusAfter, 'in_progress');
  assert.equal(message.data.note, 'Plumber will visit tomorrow morning.');
  socket.close();

  const notes = await call('GET', '/api/notifications?unread=true', { cookie: state.sara });
  assert.equal(notes.body.unreadCount, 1);
  const read = await call('PATCH', `/api/notifications/${notes.body.items[0].id}/read`, { cookie: state.sara });
  assert.equal(read.body.isRead, true);
  const notMine = await call('PATCH', `/api/notifications/${notes.body.items[0].id}/read`, { cookie: state.omar });
  assert.equal(notMine.status, 404);

  const activity = await call('GET', `/api/requests/${state.requestId}/activity`, { cookie: state.admin });
  assert.deepEqual(activity.body.items.map((a) => a.action), ['created', 'status_changed', 'note_added']);
});

test('WebSocket: only the owner receives a notification; unauthenticated or foreign-origin sockets are refused', async () => {
  await assert.rejects(openSocket(null), /refused/);
  await assert.rejects(openSocket('fmu.token=forged.token.value'), /refused/);

  const omarSocket = await openSocket(state.omar);
  let leaked = false;
  omarSocket.onmessage = () => { leaked = true; };
  const created = await call('POST', '/api/requests', { cookie: state.sara, body: { category: 'other', description: 'Hallway light is broken.' } });
  await call('PATCH', `/api/requests/${created.body.id}/status`, { cookie: state.admin, body: { status: 'in_progress' } });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(leaked, false, "Omar must not receive Sara's notification");
  omarSocket.close();
  state.extraRequestId = created.body.id;

  const key = crypto.randomBytes(16).toString('base64');
  const res = await fetch(base + '/ws', {
    headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13', Origin: 'https://evil.example', Cookie: state.sara },
  }).catch(() => null);
  assert.ok(!res || res.status !== 101);
});

test('WebSocket handshake accept value follows RFC 6455', () => {
  assert.equal(acceptKey('dGhlIHNhbXBsZSBub25jZQ=='), 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=');
});

test('UC-2: assign technician, finish, then final status cannot change', async () => {
  const techs = await call('GET', '/api/technicians', { cookie: state.admin });
  const plumber = techs.body.items.find((t) => t.specialty === 'plumbing');
  const assign = await call('PUT', `/api/requests/${state.requestId}/technician`, { cookie: state.admin, body: { technicianId: plumber.id } });
  assert.equal(assign.status, 200);
  assert.equal(assign.body.technician.fullName, plumber.fullName);

  const done = await call('PATCH', `/api/requests/${state.requestId}/status`, { cookie: state.admin, body: { status: 'done' } });
  assert.equal(done.status, 200);
  const [[row]] = await db.query('SELECT status, closed_at FROM requests WHERE id = ?', [state.requestId]);
  assert.equal(row.status, 'done');
  assert.ok(row.closed_at);

  const reopen = await call('PATCH', `/api/requests/${state.requestId}/status`, { cookie: state.admin, body: { status: 'in_progress' } });
  assert.equal(reopen.status, 409);
  const cancel = await call('POST', `/api/requests/${state.requestId}/cancel`, { cookie: state.sara });
  assert.equal(cancel.status, 409);
});

test('resident edits and cancels an Open request', async () => {
  const created = await call('POST', '/api/requests', {
    cookie: state.sara, body: { category: 'electricity', description: 'Bedroom light flickers at night.' },
  });
  const edit = await call('PATCH', `/api/requests/${created.body.id}`, { cookie: state.sara, body: { priority: 'low' } });
  assert.equal(edit.body.priority, 'low');
  const cancel = await call('POST', `/api/requests/${created.body.id}/cancel`, { cookie: state.sara });
  assert.equal(cancel.body.status, 'cancelled');
  assert.ok(cancel.body.closedAt);
});

test('technician phone is encrypted at rest and decrypted for the admin', async () => {
  const res = await call('POST', '/api/technicians', {
    cookie: state.admin, body: { fullName: 'Hany Samir', phone: '+20 109 000 1122', specialty: 'appliances' },
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.phone, '+20 109 000 1122');
  const [[row]] = await db.query('SELECT phone_encrypted FROM technicians WHERE id = ?', [res.body.id]);
  assert.match(row.phone_encrypted, /^v1:/);
  assert.ok(!row.phone_encrypted.includes('1122'));
});

test('activity log and auth log are append-only at database level', async () => {
  await assert.rejects(db.query('DELETE FROM request_activity'), /append-only/);
  await assert.rejects(db.query("UPDATE auth_events SET reason = 'x'"), /append-only/);
});

test('search input with SQL / LIKE wildcards is treated as data', async () => {
  const res = await call('GET', `/api/residents?search=${encodeURIComponent("%' OR 1=1 -- ")}`, { cookie: state.admin });
  assert.equal(res.status, 200);
  assert.equal(res.body.items.length, 0);
});

test('account lockout after 5 failed logins, even with the right password', async () => {
  for (let i = 0; i < 5; i += 1) {
    const r = await call('POST', '/api/auth/login', { body: { email: OMAR.email, password: `wrong guess ${i}x` } });
    assert.equal(r.status, 401);
  }
  const locked = await call('POST', '/api/auth/login', { body: { email: OMAR.email, password: OMAR.password } });
  assert.equal(locked.status, 429);
  assert.equal(locked.body.error.code, 'ACCOUNT_LOCKED');
});

test('auth events record success/failure with IP and timestamp; admin only', async () => {
  const forbidden = await call('GET', '/api/admin/auth-events', { cookie: state.sara });
  assert.equal(forbidden.status, 403);

  const res = await call('GET', '/api/admin/auth-events?pageSize=100', { cookie: state.admin });
  assert.equal(res.status, 200);
  const types = new Set(res.body.items.map((e) => e.eventType));
  for (const t of ['signup', 'login_success', 'login_failure', 'login_locked', 'access_denied']) {
    assert.ok(types.has(t), `missing ${t}`);
  }
  const failure = res.body.items.find((e) => e.eventType === 'login_failure' && e.reason === 'unknown_email');
  assert.ok(failure.ip);
  assert.match(failure.createdAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  assert.equal(failure.path, '/api/auth/login');
  const [rows] = await db.query("SELECT COUNT(*) AS n FROM auth_events WHERE reason LIKE '%password 1%'");
  assert.equal(rows[0].n, 0, 'passwords are never logged');
});

test('logout destroys the server session; the old cookie stops working', async () => {
  const fresh = await login(SARA);
  const out = await call('POST', '/api/auth/logout', { cookie: fresh.cookie });
  assert.equal(out.status, 204);
  assert.ok(out.setCookies.some((c) => c.startsWith('fmu.token=;')));
  const after = await call('GET', '/api/users/me', { cookie: fresh.cookie });
  assert.equal(after.status, 401);
  const [[row]] = await db.query('SELECT COUNT(*) AS n FROM sessions WHERE id = ?', [jwt.decode(fresh.cookie.split('=')[1]).sid]);
  assert.equal(row.n, 0, 'the session row is deleted, so the still-valid JWT is revoked');
});

test('a stolen but unexpired token stops working after the server session is deleted', async () => {
  const fresh = await login(SARA);
  await db.query('DELETE FROM sessions WHERE id = ?', [jwt.decode(fresh.cookie.split('=')[1]).sid]);
  assert.equal((await call('GET', '/api/users/me', { cookie: fresh.cookie })).status, 401);
});

test('idle timeout: an expired session is rejected and logged', async () => {
  const fresh = await login(SARA);
  await db.query('UPDATE sessions SET expires_at = ? WHERE id = ?', [Date.now() - 1000, jwt.decode(fresh.cookie.split('=')[1]).sid]);
  const res = await call('GET', '/api/users/me', { cookie: fresh.cookie });
  assert.equal(res.status, 401);
  assert.equal(res.body.error.code, 'SESSION_EXPIRED');
});

test('photo attachment: owner uploads PNG, admin can view it, bad files and other residents are refused', async () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
  const made = await call('POST', '/api/requests', { cookie: state.sara, body: { category: 'plumbing', description: 'Leaking pipe under the sink, see photo.' } });
  assert.equal(made.status, 201);
  assert.equal(made.body.hasPhoto, false);
  const url = `/api/requests/${made.body.id}/photo`;

  assert.equal((await call('GET', url, { cookie: state.sara })).status, 404);
  const fake = await call('PUT', url, { cookie: state.sara, body: { data: Buffer.from('not an image at all').toString('base64') } });
  assert.equal(fake.status, 400);
  const huge = await call('PUT', url, { cookie: state.sara, body: { data: Buffer.alloc(2 * 1024 * 1024 + 1, 0xff).toString('base64') } });
  assert.equal(huge.status, 400);

  assert.equal((await call('PUT', url, { cookie: state.admin, body: { data: png.toString('base64') } })).status, 403);
  assert.equal((await call('PUT', url, { cookie: state.omar, body: { data: png.toString('base64') } })).status, 404);

  const ok = await call('PUT', url, { cookie: state.sara, body: { data: png.toString('base64') } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.hasPhoto, true);

  for (const cookie of [state.sara, state.admin]) {
    const res = await fetch(base + url, { headers: { Cookie: cookie } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), png);
  }
  assert.equal((await call('GET', url, { cookie: state.omar })).status, 404);
  assert.equal((await call('GET', url)).status, 401);

  await call('POST', `/api/requests/${made.body.id}/cancel`, { cookie: state.sara });
});

test('profile: edit own name, change password logs out other devices', async () => {
  const phone = await login(SARA);
  const laptop = await login(SARA);
  const rename = await call('PATCH', '/api/users/me', { cookie: laptop.cookie, body: { fullName: 'Sara M. Ali', role: 'admin' } });
  assert.equal(rename.status, 200);
  assert.equal(rename.body.fullName, 'Sara M. Ali');
  assert.equal(rename.body.role, 'resident');

  const wrong = await call('POST', '/api/users/me/password', { cookie: laptop.cookie, body: { currentPassword: 'not my password 1', newPassword: 'a brand new passphrase 99' } });
  assert.equal(wrong.status, 400);
  const weak = await call('POST', '/api/users/me/password', { cookie: laptop.cookie, body: { currentPassword: SARA.password, newPassword: 'short' } });
  assert.equal(weak.status, 400);
  const ok = await call('POST', '/api/users/me/password', { cookie: laptop.cookie, body: { currentPassword: SARA.password, newPassword: 'a brand new passphrase 99' } });
  assert.equal(ok.status, 204);

  assert.equal((await call('GET', '/api/users/me', { cookie: phone.cookie })).status, 401, 'other device logged out');
  assert.equal((await call('GET', '/api/users/me', { cookie: laptop.cookie })).status, 200, 'this device stays in');
  const relogin = await call('POST', '/api/auth/login', { body: { email: SARA.email, password: 'a brand new passphrase 99' } });
  assert.equal(relogin.status, 200);
  SARA.password = 'a brand new passphrase 99';
  state.sara = (await login(SARA)).cookie;
});

test('preferences cookie: HttpOnly, SameSite, expiry, validated, no sensitive data', async () => {
  const res = await call('PUT', '/api/preferences', { body: { theme: 'dark', statusFilter: 'open', evil: 'x' } });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { theme: 'dark', statusFilter: 'open', lastVisitAt: null });
  const raw = res.setCookies.find((c) => c.startsWith('fmu.prefs='));
  assert.match(raw, /HttpOnly/i);
  assert.match(raw, /SameSite=Lax/i);
  assert.match(raw, /Expires=/i);
  const read = await call('GET', '/api/preferences', { cookie: raw.split(';')[0] });
  assert.equal(read.body.theme, 'dark');
  const bad = await call('PUT', '/api/preferences', { body: { theme: 'neon' } });
  assert.equal(bad.status, 400);
  const tampered = await call('GET', '/api/preferences', { cookie: 'fmu.prefs=%7Bnot-json' });
  assert.equal(tampered.body.theme, 'light');
});

test('admin edits and deletes units with the safety rules', async () => {
  const created = await call('POST', '/api/units', { cookie: state.admin, body: { unitNumber: 'Z-900', floor: 9 } });
  assert.equal(created.status, 201);
  const edit = await call('PATCH', `/api/units/${created.body.id}`, { cookie: state.admin, body: { floor: 10 } });
  assert.equal(edit.body.floor, 10);
  assert.equal(edit.body.unitNumber, 'Z-900');
  const dup = await call('PATCH', `/api/units/${created.body.id}`, { cookie: state.admin, body: { unitNumber: 'A-101' } });
  assert.equal(dup.status, 409);
  assert.equal((await call('PATCH', `/api/units/${created.body.id}`, { cookie: state.sara, body: { floor: 1 } })).status, 403);

  const occupied = await call('DELETE', `/api/units/${state.unitId}`, { cookie: state.admin });
  assert.equal(occupied.status, 409);
  assert.equal(occupied.body.error.code, 'UNIT_HAS_RESIDENTS');

  const empty = await call('DELETE', `/api/units/${created.body.id}`, { cookie: state.admin });
  assert.equal(empty.status, 204);
  assert.equal((await call('DELETE', `/api/units/${created.body.id}`, { cookie: state.admin })).status, 404);
  const [[row]] = await db.query('SELECT deleted_at FROM units WHERE id = ?', [created.body.id]);
  assert.ok(row.deleted_at, 'soft delete: the row is kept');

  const reuse = await call('POST', '/api/units', { cookie: state.admin, body: { unitNumber: 'Z-900' } });
  assert.equal(reuse.status, 201, 'a deleted unit number can be used again');
});

test('admin edits a resident; deleting a resident is soft, logs them out and keeps their requests', async () => {
  const edit = await call('PATCH', `/api/residents/${state.saraId}`, { cookie: state.admin, body: { fullName: 'Sara Ali' } });
  assert.equal(edit.status, 200);

  const socket = await openSocket(state.sara);
  const closed = new Promise((resolve) => { socket.onclose = resolve; });
  const del = await call('DELETE', `/api/residents/${state.saraId}`, { cookie: state.admin });
  assert.equal(del.status, 204);
  await closed;

  assert.equal((await call('GET', '/api/users/me', { cookie: state.sara })).status, 401);
  const login = await call('POST', '/api/auth/login', { body: { email: SARA.email, password: SARA.password } });
  assert.equal(login.status, 401);
  const list = await call('GET', '/api/requests', { cookie: state.admin });
  const sarasRequest = list.body.items.find((r) => r.id === state.requestId);
  assert.equal(sarasRequest.resident.fullName, 'Former resident');
  assert.equal((await call('DELETE', `/api/residents/${state.saraId}`, { cookie: state.admin })).status, 404);

  const open = await call('DELETE', `/api/units/${state.unitId}`, { cookie: state.admin });
  assert.equal(open.status, 409);
  assert.equal(open.body.error.code, 'UNIT_HAS_OPEN_REQUESTS');
});

test('admin edits and deactivates a technician; deactivated ones cannot be assigned', async () => {
  const techs = await call('GET', '/api/technicians', { cookie: state.admin });
  const tech = techs.body.items.find((t) => t.specialty === 'electricity');
  const edit = await call('PATCH', `/api/technicians/${tech.id}`, { cookie: state.admin, body: { phone: '+20 100 999 8877', isActive: false } });
  assert.equal(edit.body.phone, '+20 100 999 8877');
  assert.equal(edit.body.isActive, false);
  const [[row]] = await db.query('SELECT phone_encrypted FROM technicians WHERE id = ?', [tech.id]);
  assert.ok(!row.phone_encrypted.includes('8877'));
  const assign = await call('PUT', `/api/requests/${state.extraRequestId}/technician`, { cookie: state.admin, body: { technicianId: tech.id } });
  assert.equal(assign.status, 409);
  assert.equal(assign.body.error.code, 'TECHNICIAN_INACTIVE');
});

test('login rate limit per IP -> 429 (run last)', async () => {
  let status = 0;
  for (let i = 0; i < 40 && status !== 429; i += 1) {
    const r = await call('POST', '/api/auth/login', { body: { email: `ghost${i}@example.com`, password: 'nothing here 1' } });
    status = r.status;
  }
  assert.equal(status, 429);
  const [[row]] = await db.query("SELECT COUNT(*) AS n FROM auth_events WHERE event_type = 'rate_limited'");
  assert.ok(row.n >= 1);
});
