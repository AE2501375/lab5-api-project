const bcrypt = require('bcrypt');

const COST = 12;

function hashPassword(plain) {
  return bcrypt.hash(plain, COST);
}

function verifyPassword(hash, plain) {
  return bcrypt.compare(plain, hash);
}

module.exports = { hashPassword, verifyPassword };
