const { withTransaction } = require('../config/db');
const AppError = require('../utils/AppError');
const buildingRepository = require('../repositories/buildingRepository');
const userRepository = require('../repositories/userRepository');
const sessionService = require('./sessionService');
const notifier = require('./notifier');

async function deleteUnit(admin, unitId) {
  await withTransaction(async (conn) => {
    if (!(await buildingRepository.lockActiveUnit(conn, unitId))) throw AppError.notFound('Unit');
    const { residents, openRequests } = await buildingRepository.countUnitUsage(conn, unitId);
    if (residents > 0) {
      throw AppError.conflict('UNIT_HAS_RESIDENTS', 'Move or delete the residents of this unit first.');
    }
    if (openRequests > 0) {
      throw AppError.conflict('UNIT_HAS_OPEN_REQUESTS', 'This unit still has unfinished requests.');
    }
    await buildingRepository.softDeleteUnit(conn, unitId, admin.id);
  });
}

async function deleteResident(admin, residentId) {
  if (!(await userRepository.findActiveResidentById(residentId))) throw AppError.notFound('Resident');
  await userRepository.softDelete(residentId, admin.id);
  await sessionService.endAllForUser(residentId);
  notifier.disconnectUser(residentId);
}

module.exports = { deleteUnit, deleteResident };
