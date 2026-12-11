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
