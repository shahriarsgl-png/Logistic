'use strict';
const test = require('node:test'), assert = require('node:assert');
const h = require('./helpers');
test('sample data rolls over to today and real data is untouched', async () => {
  const base = await h.start(); process.env.DEMO_SEED = 'on'; try { const A = await h.adminToken(); const { db } = h; const seed = require('../lib/seed'), { dateStr } = require('../lib/time');
  await seed.ensureDrivers();
  await h.api('/api/admin/manifest', { method: 'POST', token: A, body: { shop: 'Real Shop', rows: [{ tracking_number: 'REAL-0001', recipient: 'Real Person', phone: '010-1234-5678', address: '1 Real St' }] } });
  await seed.seedSample(base);
  assert.equal(await seed.refreshSample(base), false, 'fresh sample must not be reseeded');
  await db.query("UPDATE parcels SET delivery_date = '2000-01-01' WHERE is_sample");   // pretend the sample data is from an earlier day
  const board0 = (await h.api('/api/admin/board', { token: A })).body;
  assert.equal(board0.parcels.filter(p => p.isSample).length, 0, 'board for today has no sample data');
  assert.ok(board0.anyDates.count > 0, 'board reports data on other dates');
  assert.equal(await seed.refreshSample(base), true, 'stale sample is refreshed');
  const board1 = (await h.api('/api/admin/board', { token: A })).body;
  assert.ok(board1.parcels.length >= 20, 'today has sample parcels again: ' + board1.parcels.length);
  assert.ok(board1.parcels.every(p => p.date === dateStr()));
  const real = await db.query("SELECT 1 FROM parcels WHERE tracking_number = 'REAL-0001' AND NOT is_sample");
  assert.equal(real.rowCount, 1, 'real parcel survives');
  assert.equal((await db.query("SELECT count(*)::int n FROM parcels WHERE is_sample AND delivery_date = '2000-01-01'")).rows[0].n, 0, 'old sample removed');
  } finally { process.env.DEMO_SEED = 'off'; await h.stop(); }
});
