/**
 * Authentication business logic: sign-up, login (with lockout) and logout.
 * Controllers stay thin; all security decisions are made here.
 */
const config = require('../config/env');
const AppError = require('../utils/AppError');
const userRepository = require('../repositories/userRepository');
const authEventRepository = require('../repositories/authEventRepository');
const { hashPassword, verifyPassword, needsRehash, getDummyHash } = require('../utils/password');
const { validatePasswordStrength } = require('../utils/validators');
const { toUserProfile } = require('../utils/mappers');
const { logAuthEvent } = require('./authLogger');
const sessionService = require('./sessionService');
const notifier = require('./notifier');

// Same message for unknown email, wrong password and deleted account, so an
// attacker cannot learn which emails are registered (account enumeration).
const INVALID_CREDENTIALS = new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');

/**
 * UC: Resident sign-up. Role is always 'resident' (set by the server, never the client).
 */
async function signup(req, { fullName, email, password }) {
  const weak = validatePasswordStrength(password, email);
  if (weak) throw AppError.badRequest('Some fields are invalid.', [{ field: 'password', message: weak }]);

  const passwordHash = await hashPassword(password);
  let id;
  try {
    id = await userRepository.createResident({ fullName, email, passwordHash });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      await logAuthEvent(req, { eventType: 'signup', email, reason: 'duplicate_email_rejected' });
      throw AppError.conflict('EMAIL_TAKEN', 'An account with this email already exists.');
    }
    throw err;
  }
  await logAuthEvent(req, { eventType: 'signup', userId: id, email, reason: 'created' });
  return toUserProfile(await userRepository.findActiveById(id));
}

// Checks the password, then starts a new session. Returns the profile and the token.
async function login(req, { email, password }) {
  // 1. Temporary lockout after repeated failures for this account (brute-force / credential stuffing).
  const failures = await authEventRepository.countRecentFailures(email, config.security.lockoutMinutes);
  if (failures >= config.security.lockoutFailures) {
    await logAuthEvent(req, { eventType: 'login_locked', email, reason: `${failures}_recent_failures` });
    throw new AppError(429, 'ACCOUNT_LOCKED',
      `Too many failed attempts. Try again in ${config.security.lockoutMinutes} minutes.`);
  }

  // 2. Look up the account. One bcrypt check always runs, so timing is the same either way.
  const user = await userRepository.findByEmailForLogin(email);
  const hash = user ? user.password_hash : await getDummyHash();
  const passwordOk = await verifyPassword(hash, password);

  if (!user || !passwordOk || user.deleted_at) {
    const reason = !user ? 'unknown_email' : user.deleted_at ? 'account_deleted' : 'wrong_password';
    await logAuthEvent(req, { eventType: 'login_failure', userId: user ? user.id : null, email, reason });
    throw INVALID_CREDENTIALS;
  }

  // 3. Upgrade the stored hash if the bcrypt cost has been raised since.
  if (needsRehash(user.password_hash)) {
    await userRepository.updatePasswordHash(user.id, await hashPassword(password));
  }

  // 4. A brand new session id on every login prevents session fixation.
  const token = await sessionService.start(user.id);

  await userRepository.touchLastLogin(user.id);
  await logAuthEvent(req, { eventType: 'login_success', userId: user.id, email });
  return { token, profile: toUserProfile(await userRepository.findActiveById(user.id)) };
}

// Deletes the session on the server, so the old token stops working.
async function logout(req) {
  await logAuthEvent(req, { eventType: 'logout', userId: req.user.id, email: req.user.email });
  await sessionService.end(req.sessionId);
  notifier.disconnectSession(req.user.id, req.sessionId);
}

// Changing the password logs out every other device.
async function changePassword(req, { currentPassword, newPassword }) {
  const user = await userRepository.findByEmailForLogin(req.user.email);
  if (!(await verifyPassword(user.password_hash, currentPassword))) {
    throw AppError.badRequest('Some fields are invalid.', [{ field: 'currentPassword', message: 'Current password is wrong.' }]);
  }
  const weak = validatePasswordStrength(newPassword, req.user.email);
  if (weak) throw AppError.badRequest('Some fields are invalid.', [{ field: 'newPassword', message: weak }]);

  await userRepository.updatePasswordHash(user.id, await hashPassword(newPassword));
  await sessionService.endAllForUser(user.id, req.sessionId);
  notifier.disconnectUser(user.id, req.sessionId);
}

module.exports = { signup, login, logout, changePassword };
