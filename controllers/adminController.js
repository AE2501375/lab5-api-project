/**
 * HTTP layer for admin-only building management and the security log:
 * /api/units, /api/residents, /api/technicians, /api/admin/auth-events
 */
const AppError = require('../utils/AppError');
const userRepository = require('../repositories/userRepository');
const buildingRepository = require('../repositories/buildingRepository');
const authEventRepository = require('../repositories/authEventRepository');
const buildingService = require('../services/buildingService');
const { encrypt } = require('../utils/crypto');
const { toUnit, toResident, toTechnician, toAuthEvent, pageInfo } = require('../utils/mappers');

// ----- units -----
async function listUnits(req, res) {
  res.json({ items: (await buildingRepository.listUnits()).map(toUnit) });
}

async function createUnit(req, res) {
  try {
    const id = await buildingRepository.createUnit(req.valid.body);
    res.status(201).json(toUnit(await buildingRepository.findActiveUnit(id)));
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw AppError.conflict('UNIT_NUMBER_TAKEN', 'This unit number is already used.');
    throw err;
  }
}

// PATCH /api/units/:id  (only the fields sent are changed)
async function updateUnit(req, res) {
  const { id } = req.valid.params;
  const current = await buildingRepository.findActiveUnit(id);
  if (!current) throw AppError.notFound('Unit');
  const { unitNumber = current.unit_number, floor = current.floor } = req.valid.body;
  try {
    await buildingRepository.updateUnit(id, { unitNumber, floor });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw AppError.conflict('UNIT_NUMBER_TAKEN', 'This unit number is already used.');
    throw err;
  }
  res.json(toUnit(await buildingRepository.findActiveUnit(id)));
}

async function deleteUnit(req, res) {
  await buildingService.deleteUnit(req.user, req.valid.params.id);
  res.status(204).end();
}

// ----- residents -----
async function listResidents(req, res) {
  const page = req.valid.query.page || 1;
  const pageSize = req.valid.query.pageSize || 20;
  const { rows, total } = await userRepository.listResidents(req.valid.query, pageSize, (page - 1) * pageSize);
  res.json({ items: rows.map(toResident), pagination: pageInfo(page, pageSize, total) });
}

/** PUT /api/residents/:id/unit  { "unitId": 7 } or { "unitId": null } */
async function assignUnit(req, res) {
  const { id } = req.valid.params;
  const { unitId } = req.valid.body;
  const resident = await userRepository.findActiveResidentById(id);
  if (!resident) throw AppError.notFound('Resident');
  if (unitId !== null && !(await buildingRepository.findActiveUnit(unitId))) throw AppError.notFound('Unit');
  await userRepository.setUnit(id, unitId);
  res.json(toResident(await userRepository.findActiveResidentById(id)));
}

// PATCH /api/residents/:id  { "fullName": "..." }
async function updateResident(req, res) {
  const { id } = req.valid.params;
  if (!(await userRepository.findActiveResidentById(id))) throw AppError.notFound('Resident');
  await userRepository.updateName(id, req.valid.body.fullName);
  res.json(toResident(await userRepository.findActiveResidentById(id)));
}

async function deleteResident(req, res) {
  await buildingService.deleteResident(req.user, req.valid.params.id);
  res.status(204).end();
}

// ----- technicians (phone stored encrypted, returned decrypted to the admin only) -----
async function listTechnicians(req, res) {
  res.json({ items: (await buildingRepository.listTechnicians()).map(toTechnician) });
}

async function createTechnician(req, res) {
  const { fullName, phone, specialty } = req.valid.body;
  const id = await buildingRepository.createTechnician({ fullName, phoneEncrypted: phone ? encrypt(phone) : null, specialty });
  res.status(201).json(toTechnician(await buildingRepository.findTechnician(id)));
}

// PATCH /api/technicians/:id  (also used to deactivate a technician)
async function updateTechnician(req, res) {
  const { id } = req.valid.params;
  const current = await buildingRepository.findTechnician(id);
  if (!current) throw AppError.notFound('Technician');
  const { fullName, phone, specialty, isActive } = req.valid.body;
  let phoneEncrypted = current.phone_encrypted;
  if (phone !== undefined) phoneEncrypted = phone === null ? null : encrypt(phone);
  await buildingRepository.updateTechnician(id, {
    fullName: fullName ?? current.full_name,
    phoneEncrypted,
    specialty: specialty ?? current.specialty,
    isActive: isActive ?? Boolean(current.is_active),
  });
  res.json(toTechnician(await buildingRepository.findTechnician(id)));
}

// ----- security log -----
async function listAuthEvents(req, res) {
  const page = req.valid.query.page || 1;
  const pageSize = req.valid.query.pageSize || 50;
  const { rows, total } = await authEventRepository.list(req.valid.query, pageSize, (page - 1) * pageSize);
  res.json({ items: rows.map(toAuthEvent), pagination: pageInfo(page, pageSize, total) });
}

module.exports = {
  listUnits, createUnit, updateUnit, deleteUnit,
  listResidents, assignUnit, updateResident, deleteResident,
  listTechnicians, createTechnician, updateTechnician, listAuthEvents,
};
