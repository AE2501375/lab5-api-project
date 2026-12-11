const authService = require('../services/authService');
const userRepository = require('../repositories/userRepository');
const { setLoginCookie, clearLoginCookie } = require('../utils/cookie');
const { toUserProfile } = require('../utils/mappers');

async function signup(req, res) {
  res.status(201).json(await authService.signup(req, req.valid.body));
}

async function login(req, res) {
  const { token, profile } = await authService.login(req, req.valid.body);
  setLoginCookie(res, token);
  res.status(200).json(profile);
}

async function logout(req, res) {
  await authService.logout(req);
  clearLoginCookie(res);
  res.status(204).end();
}

function me(req, res) {
  res.json(toUserProfile(req.user.row));
}

async function updateMe(req, res) {
  await userRepository.updateName(req.user.id, req.valid.body.fullName);
  res.json(toUserProfile(await userRepository.findActiveById(req.user.id)));
}

async function changePassword(req, res) {
  await authService.changePassword(req, req.valid.body);
  res.status(204).end();
}

module.exports = { signup, login, logout, me, updateMe, changePassword };
