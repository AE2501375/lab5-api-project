// Password hashing with bcrypt. bcrypt adds a random salt to every password.
const bcrypt = require('bcrypt');

const COST = 12; // 2^12 rounds: slow on purpose, so guessing passwords is slow

function hashPassword(plain) {
  return bcrypt.hash(plain, COST);
}

function verifyPassword(hash, plain) {
  return bcrypt.compare(plain, hash);
}

module.exports = { hashPassword, verifyPassword };
