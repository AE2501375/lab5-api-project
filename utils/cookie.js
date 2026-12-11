// Login cookie settings.
//   httpOnly - page JavaScript cannot read it (protects against XSS theft)
//   sameSite - not sent on cross-site POST/PATCH/DELETE (protects against CSRF)
//   secure   - only sent over HTTPS (on when TLS or production is enabled)
//   maxAge   - the browser deletes it after the idle timeout
const config = require('../config/env');

const baseOptions = {
  httpOnly: true,
  secure: config.session.cookieSecure,
  sameSite: 'lax',
  path: '/',
};

function setLoginCookie(res, token) {
  res.cookie(config.session.cookieName, token, {
    ...baseOptions,
    maxAge: config.session.idleMinutes * 60 * 1000,
  });
}

function clearLoginCookie(res) {
  res.clearCookie(config.session.cookieName, baseOptions);
}

module.exports = { setLoginCookie, clearLoginCookie };
