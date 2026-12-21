'use strict';
// Staff portal: one list of assigned and delivered orders for both roles.
// Admins and dispatchers see every driver; a driver sees only their own parcels.
const db = require('./db');
const svc = require('./service');
const { VISIBLE, http } = svc;
const ms = t => (t ? new Date(t).getTime() : null);
const row = p => ({ id: p.id, trackingNumber: p.tracking_number, recipient: p.recipient_name, address: p.address, shop: p.shop, status: p.status, driver: p.driver_name || null,
  due: p.due_time ? String(p.due_time).slice(0, 5) : null, statusAt: ms(p.status_at), note: p.delivery_note || null, proofId: p.proof_id || null, isSample: !!p.is_sample, attempt: p.attempt });
async function orders(role, driverId) {
  const own = role === 'driver' ? ' AND p.driver_id = $1' : '', args = role === 'driver' ? [driverId] : [];
  const sql = st => `SELECT p.*, d.name AS driver_name, (SELECT id FROM proofs WHERE parcel_id = p.id ORDER BY id DESC LIMIT 1) AS proof_id
    FROM parcels p LEFT JOIN drivers d ON d.id = p.driver_id WHERE ${VISIBLE} AND p.status IN (${st})${own}`;
  const assigned = (await db.query(sql("'assigned','picked_up','out_for_delivery'") + ' ORDER BY COALESCE(p.due_time, \'99:99\'), p.id LIMIT 200', args)).rows.map(row);
  const delivered = (await db.query(sql("'delivered'") + ' ORDER BY p.status_at DESC LIMIT 200', args)).rows.map(row);
  const total = (await db.query(`SELECT count(*) FILTER (WHERE p.status = 'delivered')::int AS delivered, count(*) FILTER (WHERE p.status IN ('assigned','picked_up','out_for_delivery'))::int AS assigned, count(*) FILTER (WHERE p.status = 'delivered' AND p.has_proof)::int AS proofs
    FROM parcels p WHERE ${VISIBLE}${own}`, args)).rows[0];
  return { role, assigned, delivered, totals: total };
}
async function proof(id, role, driverId) {
  const r = (await db.query('SELECT x.mime, x.data, p.driver_id FROM proofs x JOIN parcels p ON p.id = x.parcel_id WHERE x.id = $1', [id])).rows[0];
  if (!r || (role === 'driver' && r.driver_id !== driverId)) throw http(404, 'Not found');
  return r;
}
module.exports = { orders, proof };
