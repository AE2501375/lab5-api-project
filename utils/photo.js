const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const AppError = require('./AppError');

const DIR = path.join(__dirname, '..', 'uploads');
const MAX_BYTES = 2 * 1024 * 1024;

function detectType(buffer) {
  if (buffer.length > 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  return null;
}

function save(base64) {
  if (typeof base64 !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    throw AppError.badRequest('Send the photo as base64 text in the "data" field.');
  }
  const buffer = Buffer.from(base64, 'base64');
  if (buffer.length > MAX_BYTES) throw AppError.badRequest('The photo must be 2 MB or smaller.');
  const type = detectType(buffer);
  if (!type) throw AppError.badRequest('Only PNG and JPEG photos are allowed.');

  fs.mkdirSync(DIR, { recursive: true });
  const name = `${crypto.randomBytes(16).toString('hex')}.${type}`;
  fs.writeFileSync(path.join(DIR, name), buffer);
  return name;
}

function pathOf(name) {
  return path.join(DIR, path.basename(name));
}

function remove(name) {
  if (name) fs.rm(pathOf(name), { force: true }, () => {});
}

module.exports = { save, pathOf, remove };
