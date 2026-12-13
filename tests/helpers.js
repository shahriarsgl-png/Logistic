'use strict';
// Test harness: needs a throwaway PostgreSQL database (TEST_DATABASE_URL). The schema is wiped and rebuilt on every run.
const url = process.env.TEST_DATABASE_URL;
if (!url) { console.error('Set TEST_DATABASE_URL to a disposable PostgreSQL database to run the tests'); process.exit(1); }
process.env.DATABASE_URL = url; process.env.NODE_ENV = 'test'; process.env.SESSION_SECRET = 'test-secret'; process.env.DEMO_SEED = 'off'; process.env.DISPATCHER_PASSWORD = 'test-admin-pass';
const db = require('../lib/db');
const seed = require('../lib/seed');
const { createApp } = require('../server');

let server, base;
async function start() {
  await db.query('DROP SCHEMA public CASCADE'); await db.query('CREATE SCHEMA public');
  await db.migrate(); await seed.ensureDrivers();
  server = createApp().listen(0); base = 'http://localhost:' + server.address().port; return base;
}
async function stop() { await new Promise(r => server.close(r)); await db.close(); }
async function api(path, { method = 'GET', body, token, raw } = {}) {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = raw ? null : await r.json().catch(() => ({})); return { status: r.status, body: j, headers: r.headers, res: r };
}
const adminToken = async () => (await api('/api/auth/login', { method: 'POST', body: { role: 'admin', username: 'admin', password: 'test-admin-pass' } })).body.token;
const driverToken = async (id = 1, pin) => (await api('/api/auth/login', { method: 'POST', body: { role: 'driver', driverId: id, pin: pin || String(id).repeat(4) } })).body.token;
let n = 0; const eid = p => `${p}-${Date.now()}-${++n}-${Math.random().toString(36).slice(2, 8)}`;
const jpeg = () => 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, 1), Buffer.from([0xff, 0xd9])]).toString('base64');
async function makeParcel(token, over = {}) {
  const tn = over.tracking_number || 'TST' + Date.now().toString(36).toUpperCase() + (++n);
  const r = await api('/api/admin/manifest', { method: 'POST', token, body: { shop: 'Test Shop', rows: [{ tracking_number: tn, recipient: 'Ji Woo Park', phone: '010-1234-5678', email: 'jiwoo@example.com', address: '1 Test Road', description: 'Box', driver: 'Minjun Kim', ...over }] } });
  const board = (await api('/api/admin/board?date=all', { token })).body, p = board.parcels.find(x => x.trackingNumber === tn.toUpperCase());
  return { tn: tn.toUpperCase(), parcel: p, import: r.body };
}
const baseUrl = () => base;
module.exports = { baseUrl, start, stop, api, adminToken, driverToken, eid, jpeg, makeParcel, db };
