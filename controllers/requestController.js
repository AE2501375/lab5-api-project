const requestService = require('../services/requestService');

async function create(req, res) {
  const created = await requestService.createRequest(req.user, req.valid.body);
  res.status(201).location(`/api/requests/${created.id}`).json(created);
}

async function list(req, res) {
  res.json(await requestService.listRequests(req.user, req.valid.query));
}

async function getOne(req, res) {
  res.json(await requestService.getRequest(req.user, req.valid.params.id));
}

async function edit(req, res) {
  res.json(await requestService.editRequest(req.user, req.valid.params.id, req.valid.body));
}

async function uploadPhoto(req, res) {
  res.json(await requestService.setPhoto(req.user, req.valid.params.id, req.body && req.body.data));
}

async function getPhoto(req, res) {
  const file = await requestService.getPhotoPath(req.user, req.valid.params.id);
  res.set('Cache-Control', 'private, no-store');
  res.sendFile(file);
}

async function cancel(req, res) {
  res.json(await requestService.cancelRequest(req.user, req.valid.params.id));
}

async function updateStatus(req, res) {
  res.json(await requestService.updateStatus(req.user, req.valid.params.id, req.valid.body));
}

async function assignTechnician(req, res) {
  res.json(await requestService.assignTechnician(req.user, req.valid.params.id, req.valid.body.technicianId));
}

async function activity(req, res) {
  res.json(await requestService.getActivity(req.valid.params.id));
}

module.exports = { create, list, getOne, edit, uploadPhoto, getPhoto, cancel, updateStatus, assignTechnician, activity };
