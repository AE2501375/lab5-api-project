const { withTransaction } = require('../config/db');
const AppError = require('../utils/AppError');
const requestRepository = require('../repositories/requestRepository');
const buildingRepository = require('../repositories/buildingRepository');
const { toRequest, toActivity, toNotification, pageInfo } = require('../utils/mappers');
const { notifyUser } = require('./notifier');
const photos = require('../utils/photo');

const ADMIN_TRANSITIONS = {
  open: ['in_progress'],
  in_progress: ['done'],
  done: [],
  cancelled: [],
};

const STATUS_LABEL = { open: 'Open', in_progress: 'In Progress', done: 'Done', cancelled: 'Cancelled' };

async function getVisibleRequest(user, id) {
  const row = await requestRepository.findById(id);
  if (!row || (user.role === 'resident' && row.resident_id !== user.id)) {
    throw AppError.notFound('Request');
  }
  return row;
}

async function createRequest(user, input) {

  if (!user.unitId) {
    throw AppError.conflict('NO_UNIT_ASSIGNED',
      'Your account is not linked to a unit yet. Please contact the building manager.');
  }
  const unit = await buildingRepository.findActiveUnit(user.unitId);
  if (!unit) {
    throw AppError.conflict('NO_UNIT_ASSIGNED', 'Your unit is no longer active. Please contact the building manager.');
  }

  const id = await withTransaction(async (conn) => {
    const requestId = await requestRepository.insertRequest(conn, {
      unitId: unit.id,
      residentId: user.id,
      category: input.category,
      description: input.description,
      priority: input.priority || 'medium',
    });
    await requestRepository.insertActivity(conn, { requestId, actorId: user.id, action: 'created', newValue: 'open' });
    return requestId;
  });

  return toRequest(await requestRepository.findById(id));
}

async function listRequests(user, query) {
  const page = query.page || 1;
  const pageSize = query.pageSize || 20;
  const filters = { status: query.status, category: query.category, priority: query.priority };
  if (user.role === 'resident') {
    filters.residentId = user.id;
  } else {
    filters.unitId = query.unitId;
    filters.technicianId = query.technicianId;
  }
  const { rows, total } = await requestRepository.list(filters, pageSize, (page - 1) * pageSize);
  return { items: rows.map(toRequest), pagination: pageInfo(page, pageSize, total) };
}

async function getRequest(user, id) {
  return toRequest(await getVisibleRequest(user, id));
}

async function editRequest(user, id, changes) {
  if (Object.keys(changes).length === 0) {
    throw AppError.badRequest('Send at least one of category, description or priority.');
  }
  await withTransaction(async (conn) => {
    const current = await requestRepository.findByIdForUpdate(conn, id);
    if (!current || current.resident_id !== user.id) throw AppError.notFound('Request');
    if (current.status !== 'open') {
      throw AppError.conflict('REQUEST_NOT_OPEN', 'Only Open requests can be edited.');
    }
    const next = {
      category: changes.category ?? current.category,
      description: changes.description ?? current.description,
      priority: changes.priority ?? current.priority,
    };
    const changed = Object.keys(next).filter((k) => next[k] !== current[k]);
    if (changed.length === 0) return;
    await requestRepository.updateDetails(conn, id, next);
    await requestRepository.insertActivity(conn, {
      requestId: id, actorId: user.id, action: 'edited', newValue: changed.join(','),
    });
  });
  return toRequest(await requestRepository.findById(id));
}

async function setPhoto(user, id, data) {
  const saved = photos.save(data);
  let oldFile = null;
  try {
    await withTransaction(async (conn) => {
      const current = await requestRepository.findByIdForUpdate(conn, id);
      if (!current || current.resident_id !== user.id) throw AppError.notFound('Request');
      if (current.status !== 'open') {
        throw AppError.conflict('REQUEST_NOT_OPEN', 'Photos can only be added to Open requests.');
      }
      oldFile = current.photo_file;
      await requestRepository.setPhoto(conn, id, saved);
      await requestRepository.insertActivity(conn, { requestId: id, actorId: user.id, action: 'edited', newValue: 'photo' });
    });
  } catch (err) {
    photos.remove(saved);
    throw err;
  }
  photos.remove(oldFile);
  return toRequest(await requestRepository.findById(id));
}

async function getPhotoPath(user, id) {
  const row = await getVisibleRequest(user, id);
  if (!row.photo_file) throw AppError.notFound('Photo');
  return photos.pathOf(row.photo_file);
}

async function cancelRequest(user, id) {
  await withTransaction(async (conn) => {
    const current = await requestRepository.findByIdForUpdate(conn, id);
    if (!current || current.resident_id !== user.id) throw AppError.notFound('Request');
    if (current.status !== 'open') {
      throw AppError.conflict('REQUEST_NOT_OPEN', 'Only Open requests can be cancelled.');
    }
    await requestRepository.updateStatus(conn, id, 'cancelled');
    await requestRepository.insertActivity(conn, {
      requestId: id, actorId: user.id, action: 'cancelled', oldValue: 'open', newValue: 'cancelled',
    });
  });
  return toRequest(await requestRepository.findById(id));
}

async function updateStatus(admin, id, { status, note }) {
  const result = await withTransaction(async (conn) => {
    const current = await requestRepository.findByIdForUpdate(conn, id);
    if (!current) throw AppError.notFound('Request');

    const allowed = ADMIN_TRANSITIONS[current.status] || [];
    if (!allowed.includes(status)) {
      throw AppError.conflict('INVALID_STATUS_TRANSITION',
        `A request cannot move from ${current.status} to ${status}.`);
    }

    await requestRepository.updateStatus(conn, id, status);
    await requestRepository.insertActivity(conn, {
      requestId: id, actorId: admin.id, action: 'status_changed', oldValue: current.status, newValue: status,
    });
    if (note) {
      await requestRepository.insertActivity(conn, { requestId: id, actorId: admin.id, action: 'note_added', note });
    }

    const notification = await requestRepository.insertNotification(conn, {
      userId: current.resident_id,
      requestId: id,
      statusAfter: status,
      message: `Your request #${id} is now ${STATUS_LABEL[status]}.`,
      note,
    });
    return { residentId: current.resident_id, notification };
  });

  notifyUser(result.residentId, 'notification:new', toNotification(result.notification));
  const updated = await requestRepository.findById(id);
  return { id: updated.id, status: updated.status, updatedAt: toRequest(updated).updatedAt };
}

async function assignTechnician(admin, id, technicianId) {
  await withTransaction(async (conn) => {
    const current = await requestRepository.findByIdForUpdate(conn, id);
    if (!current) throw AppError.notFound('Request');
    if (!['open', 'in_progress'].includes(current.status)) {
      throw AppError.conflict('REQUEST_CLOSED', 'Technicians can only be assigned to Open or In Progress requests.');
    }
    if (technicianId !== null) {
      const tech = await buildingRepository.findTechnician(technicianId, conn);
      if (!tech) throw AppError.notFound('Technician');
      if (!tech.is_active) throw AppError.conflict('TECHNICIAN_INACTIVE', 'This technician is deactivated.');
    }
    if (current.technician_id === technicianId) return;
    await requestRepository.setTechnician(conn, id, technicianId);

    await requestRepository.insertActivity(conn, {
      requestId: id,
      actorId: admin.id,
      action: 'technician_assigned',
      oldValue: current.technician_id ? `technician:${current.technician_id}` : null,
      newValue: technicianId ? `technician:${technicianId}` : null,
    });
  });
  const updated = toRequest(await requestRepository.findById(id));
  return { id: updated.id, technician: updated.technician };
}

async function getActivity(id) {
  const row = await requestRepository.findById(id);
  if (!row) throw AppError.notFound('Request');
  return { items: (await requestRepository.listActivity(id)).map(toActivity) };
}

module.exports = {
  ADMIN_TRANSITIONS,
  createRequest, listRequests, getRequest, editRequest, setPhoto, getPhotoPath, cancelRequest,
  updateStatus, assignTechnician, getActivity,
};
