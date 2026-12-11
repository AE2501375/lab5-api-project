// Authentication and authorisation:
//   requireAuth          -> 401 unless the cookie holds a valid session
//   requireRole('admin') -> 403 unless the user has one of the listed roles
// The role is read from the database on every request, never from the client.
const config = require('../config/env');
const AppError = require('../utils/AppError');
const userRepository = require('../repositories/userRepository');
const sessionService = require('../services/sessionService');
const { logAuthEvent } = require('../services/authLogger');
const { setLoginCookie, clearLoginCookie } = require('../utils/cookie');

async function requireAuth(req, res, next) {
  const token = req.cookies[config.session.cookieName];
  if (!token) throw AppError.unauthenticated();

  const { session, error, userId } = await sessionService.check(token);
  if (error) {
    clearLoginCookie(res);
    if (error === 'invalid') throw AppError.unauthenticated();
    await logAuthEvent(req, { eventType: 'session_expired', userId, reason: error });
    throw new AppError(401, 'SESSION_EXPIRED', 'Your session has expired. Please log in again.');
  }

  const user = await userRepository.findActiveById(session.userId);
  if (!user) {
    await sessionService.end(session.id);
    clearLoginCookie(res);
    await logAuthEvent(req, { eventType: 'session_expired', reason: 'account_deleted' });
    throw AppError.unauthenticated();
  }

  setLoginCookie(res, await sessionService.renew(session));
  req.sessionId = session.id;
  req.user = {
    id: user.id,
    role: user.role,
    fullName: user.full_name,
    email: user.email,
    unitId: user.unit_id,
    row: user,
  };
  next();
}

function requireRole(...roles) {
  return async (req, res, next) => {
    if (!req.user) throw AppError.unauthenticated();
    if (!roles.includes(req.user.role)) {
      await logAuthEvent(req, {
        eventType: 'access_denied',
        userId: req.user.id,
        reason: `role_${req.user.role}_needs_${roles.join('_or_')}`,
      });
      throw AppError.forbidden();
    }
    next();
  };
}

module.exports = { requireAuth, requireRole };
