'use strict';
// Driver live location. The driver opts in on the driver app; we keep only the latest point per driver.
// Customers see it on their tracking link only while their parcel is out for delivery and the point is fresh.
const db = require('./db');
const { http } = require('./service');
const FRESH_MS = 10 * 60 * 1000;
async function set(driverId, b) {
  const lat = Number(b && b.lat), lng = Number(b && b.lng), acc = b && b.accuracy != null ? Number(b.accuracy) : null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) throw http(400, 'Invalid location');
  await db.query(`INSERT INTO driver_locations (driver_id, lat, lng, accuracy, updated_at) VALUES ($1, $2, $3, $4, now())
    ON CONFLICT (driver_id) DO UPDATE SET lat = EXCLUDED.lat, lng = EXCLUDED.lng, accuracy = EXCLUDED.accuracy, updated_at = now()`, [driverId, lat, lng, Number.isFinite(acc) ? Math.min(acc, 99999) : null]);
  return { ok: true };
}
async function clear(driverId) { await db.query('DELETE FROM driver_locations WHERE driver_id = $1', [driverId]); return { ok: true }; }
// Public view for a tracking link: rounded to about 1 metre, with the time it was shared.
async function liveFor(driverId) {
  if (!driverId) return null;
  const r = (await db.query('SELECT lat, lng, accuracy, updated_at FROM driver_locations WHERE driver_id = $1', [driverId])).rows[0];
  if (!r || Date.now() - new Date(r.updated_at).getTime() > FRESH_MS) return null;
  return { lat: Math.round(r.lat * 1e5) / 1e5, lng: Math.round(r.lng * 1e5) / 1e5, accuracy: r.accuracy == null ? null : Math.round(r.accuracy), at: new Date(r.updated_at).getTime() };
}
module.exports = { set, clear, liveFor, FRESH_MS };
