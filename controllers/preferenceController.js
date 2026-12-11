const config = require('../config/env');

const COOKIE = 'fmu.prefs';
const DEFAULTS = { theme: 'light', statusFilter: 'all', lastVisitAt: null };
const SIX_MONTHS = 180 * 24 * 60 * 60 * 1000;

function read(req) {
  try {
    return { ...DEFAULTS, ...JSON.parse(req.cookies[COOKIE]) };
  } catch {
    return { ...DEFAULTS };
  }
}

function save(res, preferences) {
  res.cookie(COOKIE, JSON.stringify(preferences), {
    httpOnly: true,
    secure: config.session.cookieSecure,
    sameSite: 'lax',
    maxAge: SIX_MONTHS,
  });
}

function get(req, res) {
  const preferences = read(req);
  save(res, { ...preferences, lastVisitAt: new Date().toISOString() });
  res.json(preferences);
}

function update(req, res) {
  const preferences = { ...read(req), ...req.valid.body };
  save(res, preferences);
  res.json(preferences);
}

module.exports = { get, update };
