/**
 * HTTP layer for /api/auth and /api/users/me.
 * Controllers only translate HTTP <-> service calls; no business rules here.
 */
const authService = require('../services/authService');
const userRepository = require('../repositories/userRepository');
const { setLoginCookie, clearLoginCookie } = require('../utils/cookie');
const { toUserProfile } = require('../utils/mappers');

// POST /api/auth/signup -> 201 profile (the user still has to log in)
async function signup(req, res) {
  res.status(201).json(await authService.signup(req, req.valid.body));
}

// POST /api/auth/login -> 200 profile + HttpOnly login cookie
async function login(req, res) {
  const { token, profile } = await authService.login(req, req.valid.body);
  setLoginCookie(res, token);
  res.status(200).json(profile);
}

// POST /api/auth/logout -> 204, session deleted and cookie cleared
async function logout(req, res) {
  await authService.logout(req);
  clearLoginCookie(res);
  res.status(204).end();
}

// GET /api/users/me
function me(req, res) {
  res.json(toUserProfile(req.user.row));
}

// PATCH /api/users/me  { "fullName": "..." }
async function updateMe(req, res) {
  await userRepository.updateName(req.user.id, req.valid.body.fullName);
  res.json(toUserProfile(await userRepository.findActiveById(req.user.id)));
}

// POST /api/users/me/password
async function changePassword(req, res) {
  await authService.changePassword(req, req.valid.body);
  res.status(204).end();
}

module.exports = { signup, login, logout, me, updateMe, changePassword };
