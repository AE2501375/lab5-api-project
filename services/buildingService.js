// Rules for editing and deleting units and residents. Deletes are "soft": the
// row stays (so old requests keep their history) but is marked with deleted_at.
const { withTransaction } = require('../config/db');
const AppError = require('../utils/AppError');
const buildingRepository = require('../repositories/buildingRepository');
const userRepository = require('../repositories/userRepository');
const sessionService = require('./sessionService');
const notifier = require('./notifier');

// A unit cannot be deleted while someone lives in it or a repair is unfinished.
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

// A deleted resident is logged out immediately and cannot log in again.
async function deleteResident(admin, residentId) {
  if (!(await userRepository.findActiveResidentById(residentId))) throw AppError.notFound('Resident');
  await userRepository.softDelete(residentId, admin.id);
  await sessionService.endAllForUser(residentId);
  notifier.disconnectUser(residentId);
}

module.exports = { deleteUnit, deleteResident };
