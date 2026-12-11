/**
 * Repository for `units` and `technicians` (building data managed by the admin).
 */
const { db } = require('../config/db');

// ---------- units ----------
async function listUnits() {
  const [rows] = await db.query(
    'SELECT id, unit_number, floor FROM units WHERE deleted_at IS NULL ORDER BY unit_number',
  );
  return rows;
}

async function findActiveUnit(id) {
  const [rows] = await db.query(
    'SELECT id, unit_number, floor FROM units WHERE id = ? AND deleted_at IS NULL LIMIT 1',
    [id],
  );
  return rows[0] || null;
}

async function createUnit({ unitNumber, floor }) {
  const [result] = await db.query('INSERT INTO units (unit_number, floor) VALUES (?, ?)', [unitNumber, floor ?? null]);
  return result.insertId;
}

async function updateUnit(id, { unitNumber, floor }) {
  await db.query('UPDATE units SET unit_number = ?, floor = ? WHERE id = ?', [unitNumber, floor, id]);
}

// Locks the unit row until the transaction ends.
async function lockActiveUnit(conn, id) {
  const [rows] = await conn.query('SELECT id FROM units WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [id]);
  return rows[0] || null;
}

async function countUnitUsage(conn, id) {
  const [[row]] = await conn.query(
    `SELECT
       (SELECT COUNT(*) FROM users WHERE unit_id = ? AND deleted_at IS NULL) AS residents,
       (SELECT COUNT(*) FROM requests WHERE unit_id = ? AND status IN ('open','in_progress')) AS openRequests`,
    [id, id],
  );
  return { residents: Number(row.residents), openRequests: Number(row.openRequests) };
}

async function softDeleteUnit(conn, id, deletedBy) {
  await conn.query('UPDATE units SET deleted_at = CURRENT_TIMESTAMP, deleted_by = ? WHERE id = ?', [deletedBy, id]);
}

// ---------- technicians ----------
async function listTechnicians() {
  const [rows] = await db.query(
    'SELECT id, full_name, phone_encrypted, specialty, is_active FROM technicians ORDER BY full_name',
  );
  return rows;
}

async function findTechnician(id, conn = db) {
  const [rows] = await conn.query(
    'SELECT id, full_name, phone_encrypted, specialty, is_active FROM technicians WHERE id = ? LIMIT 1',
    [id],
  );
  return rows[0] || null;
}

/** @param {{fullName:string, phoneEncrypted:string|null, specialty:string|null}} t */
async function createTechnician(t) {
  const [result] = await db.query(
    'INSERT INTO technicians (full_name, phone_encrypted, specialty) VALUES (?, ?, ?)',
    [t.fullName, t.phoneEncrypted, t.specialty ?? null],
  );
  return result.insertId;
}

async function updateTechnician(id, t) {
  await db.query(
    'UPDATE technicians SET full_name = ?, phone_encrypted = ?, specialty = ?, is_active = ? WHERE id = ?',
    [t.fullName, t.phoneEncrypted, t.specialty, t.isActive ? 1 : 0, id],
  );
}

module.exports = {
  listUnits, findActiveUnit, createUnit, updateUnit, lockActiveUnit, countUnitUsage, softDeleteUnit,
  listTechnicians, findTechnician, createTechnician, updateTechnician,
};
