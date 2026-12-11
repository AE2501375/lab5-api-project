const jwt = require('jsonwebtoken');
const config = require('../config/env');

function signToken(sessionId, userId) {
  return jwt.sign({ sid: sessionId, id: userId }, config.session.secret, {
    algorithm: 'HS256',
    expiresIn: config.session.idleMinutes * 60,
  });
}

function readToken(token) {
  if (!token) return null;
  try {
    return jwt.verify(token, config.session.secret, { algorithms: ['HS256'] });
  } catch {
    return null;
  }
}

module.exports = { signToken, readToken };
