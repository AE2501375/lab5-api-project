// Password hashing with bcrypt. bcrypt adds a random salt to every password
// and stores the cost and salt inside the hash string ($2b$12$...).
const crypto = require('crypto');
const bcrypt = require('bcrypt');

// 2^12 rounds. A higher number makes guessing passwords slower.
const COST = 12;

function hashPassword(plain) {
  return bcrypt.hash(plain, COST);
}

async function verifyPassword(hash, plain) {
  try {
    return await bcrypt.compare(plain, hash);
  } catch {
    return false;
  }
}

// True when a stored hash was made with a lower cost than we use now.
function needsRehash(hash) {
  return bcrypt.getRounds(hash) < COST;
}

// Used when the email does not exist, so a failed login takes the same time
// whether or not the account is real (stops account enumeration).
let dummyHashPromise = null;
function getDummyHash() {
  if (!dummyHashPromise) dummyHashPromise = hashPassword(crypto.randomBytes(32).toString('hex'));
  return dummyHashPromise;
}

module.exports = { hashPassword, verifyPassword, needsRehash, getDummyHash };
