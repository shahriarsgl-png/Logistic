'use strict';
// Demo data. Every seeded parcel is flagged is_sample = true so it can be told apart from real records and removed in one click.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
// Three small illustrated sample photos (a parcel left at a front door) so demo deliveries show proof of delivery.
const proofPhoto = i => { for (const dir of ['sample', '.']) { try { return 'data:image/jpeg;base64,' + fs.readFileSync(path.join(__dirname, dir, `proof-${(i % 3) + 1}.jpg`)).toString('base64'); } catch { /* try next folder */ } } return undefined; }; // photos live in lib/sample/, or directly in lib/ if uploaded flat
const db = require('./db');
const svc = require('./service');
const { hashPin } = require('./auth');
const { dateStr, nowMin } = require('./time');

const SHOPS = ['Mugunghwa Mart', 'Seoul Sneakers', 'BlueFern Books', 'Gadget Hub'];
const NAMES = ['Ara Han', 'Beom Seok', 'Chae Won', 'Dae Ho', 'Eun Ji', 'Gyu Min', 'Ha Eun', 'In Su', 'Ji Woo', 'Kang Min', 'Lia Yoon', 'Min Seo', 'Nari Jung', 'Ok Ju', 'Pil Sung', 'Rae Bin', 'Sun Hee', 'Tae Yang', 'Uri Cho', 'Yu Na', 'Won Jae', 'Yeon Woo', 'Zin Ho', 'Bora Kang'];
const ITEMS = ['Shoes (1 box)', 'Books (2)', 'Phone case', 'Kitchen set', 'Jacket', 'Headphones', 'Skincare bundle', 'Backpack'];
const OFFSETS = [-40, 10, 40, 80, 120, 170];
const hmOf = m => { m = Math.max(15, Math.min(1439, m)); return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };

async function ensureDrivers() {
  if ((await db.query('SELECT 1 FROM drivers LIMIT 1')).rowCount) return;
  for (const [i, n] of ['Minjun Kim', 'Seoyeon Park', 'Jiho Lee', 'Hana Choi'].entries())
    await db.query('INSERT INTO drivers(name, phone, pin_hash) VALUES ($1,$2,$3)', [n, '010-9000-' + (1000 + i), hashPin(String(i + 1).repeat(4))]);
}
async function seedSample(base) {
  const base15 = Math.floor(nowMin() / 15) * 15, run = crypto.randomBytes(3).toString('hex'), T0 = Date.now() - 3 * 3600e3;
  const drivers = (await db.query('SELECT id, name FROM drivers WHERE active ORDER BY id')).rows; if (!drivers.length) return { imported: 0 };
  const stamp = (await db.query("SELECT count(*)::int AS n FROM parcels WHERE tracking_number LIKE 'SR-DEMO-%'")).rows[0].n;
  const rows = NAMES.map((n, i) => ({ tracking_number: `SR-DEMO-${1001 + stamp + i}`, shop: SHOPS[i % 4], order_ref: `ORD-${1001 + i}`, priority: i % 5 === 2 ? 'express' : 'standard', recipient: n, phone: '010-5555-' + (1000 + i * 7), email: `sample${i}@example.com`,
    address: `${10 + i * 3} Harbor Rd, Zone ${'ABCD'[i % 4]}`, description: ITEMS[i % ITEMS.length], weight_kg: (1 + (i % 5) * 0.8).toFixed(1), driver: i < 20 ? drivers[i % drivers.length].name : '', due: hmOf(base15 + OFFSETS[Math.floor(i / 4)]), date: dateStr() }));
  const res = await svc.importManifest({ filename: 'sample-manifest.csv', shop: 'Demo shops', rows, actor: 'sample-data', base, sample: true, at: T0 });
  const parcels = (await db.query('SELECT id, driver_id, tracking_number FROM parcels WHERE tracking_number = ANY($1)', [res.trackingNumbers])).rows;
  const byTn = Object.fromEntries(parcels.map(p => [p.tracking_number, p]));
  const plan = [[0, ['picked_up', 'out_for_delivery', 'delivered'], 120], [1, ['picked_up', 'out_for_delivery', 'delivered'], 95], [2, ['picked_up', 'out_for_delivery', 'delivered'], 70],
    [3, ['picked_up', 'out_for_delivery', 'failed'], 55], [4, ['picked_up', 'out_for_delivery'], 40], [5, ['picked_up', 'out_for_delivery'], 35], [6, ['picked_up'], 25], [7, ['picked_up'], 20]];
  for (const [idx, steps, minsAgo] of plan) {
    const p = byTn[`SR-DEMO-${1001 + stamp + idx}`]; if (!p) continue; const drv = drivers.find(d => d.id === p.driver_id);
    for (const [k, st] of steps.entries()) {
      await svc.driverEvent(drv, { eventId: `seed-${run}-${idx}-${st}`, parcelId: p.id, status: st, at: Date.now() - (minsAgo - k * 8) * 60e3,
        reason: st === 'failed' ? 'Customer unavailable' : undefined, note: st === 'failed' ? 'Nobody answered the door' : st === 'delivered' ? 'Handed to recipient' : undefined, photo: st === 'delivered' ? proofPhoto(idx) : undefined }, base, { trusted: true });
    }
  }
  await svc.setSetting('sample_proofs_v1', '1'); // samples seeded from now on already carry proof photos
  return { imported: res.imported };
}
async function clearSample() {
  const p = await db.query('DELETE FROM parcels WHERE is_sample'); await db.query('DELETE FROM manifests WHERE is_sample');
  svc.changed('sample'); return { removed: p.rowCount };
}
async function sampleIsStale(base) {
  const r = (await db.query("SELECT count(*)::int AS n, count(*) FILTER (WHERE delivery_date = $1)::int AS today FROM parcels WHERE is_sample", [dateStr()])).rows[0];
  if (r.n > 0 && r.today === 0) return true; // sample parcels exist, but none belong to today
  // sample notifications carry a tracking link built from the server address: rebuild them if it was wrong (e.g. localhost)
  if (r.n > 0 && base) { const b = await db.query("SELECT 1 FROM notifications n JOIN parcels p ON p.id = n.parcel_id WHERE p.is_sample AND n.body NOT LIKE $1 LIMIT 1", [`%${base}/t/%`]); return b.rowCount > 0; }
  return false;
}
async function refreshSample(base) {
  if (process.env.DEMO_SEED === 'off') return false;
  // one-time upgrade: sample deliveries made before proof photos existed are rebuilt with photos (real data is never touched)
  const needProof = !(await svc.getSetting('sample_proofs_v1')) && (await db.query('SELECT 1 FROM parcels WHERE is_sample LIMIT 1')).rowCount > 0;
  await svc.setSetting('sample_proofs_v1', '1');
  if (!needProof && !(await sampleIsStale(base))) return false;
  await clearSample(); await seedSample(base); return true; // real (non-sample) data is never touched
}
async function bootData(base) {
  await ensureDrivers();
  if (process.env.DEMO_SEED === 'off') return;
  if (!(await svc.getSetting('sample_seeded'))) {
    await svc.setSetting('sample_seeded', '1');
    if (!(await db.query('SELECT 1 FROM parcels LIMIT 1')).rowCount) await seedSample(base);
    return;
  }
  await refreshSample(base);
  setInterval(() => refreshSample(base).catch(e => console.error('sample refresh failed', e.message)), 30 * 60e3).unref(); // roll over at midnight
}
module.exports = { seedSample, clearSample, bootData, refreshSample, ensureDrivers };
