// Display preferences, kept in their own cookie. It holds nothing sensitive:
// the colour theme, the last status filter used and the time of the last visit.
const config = require('../config/env');

const COOKIE = 'fmu.prefs';
const DEFAULTS = { theme: 'light', statusFilter: 'all', lastVisitAt: null };
const SIX_MONTHS = 180 * 24 * 60 * 60 * 1000;

function read(req) {
  try {
    return { ...DEFAULTS, ...JSON.parse(req.cookies[COOKIE]) };
  } catch {
    return { ...DEFAULTS }; // no cookie yet, or someone edited it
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

// GET /api/preferences -> returns the saved values and records this visit
function get(req, res) {
  const preferences = read(req);
  save(res, { ...preferences, lastVisitAt: new Date().toISOString() });
  res.json(preferences);
}

// PUT /api/preferences  { "theme": "dark" }
function update(req, res) {
  const preferences = { ...read(req), ...req.valid.body };
  save(res, preferences);
  res.json(preferences);
}

module.exports = { get, update };
