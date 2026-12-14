'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const H = require('./helpers');
const { api, eid } = H;
let admin, d1;
const step = (token, parcelId, status, extra = {}) => api('/api/driver/events', { method: 'POST', token, body: { eventId: eid('ev'), parcelId, status, ...extra } });
const notifs = async (parcelId) => (await api(`/api/admin/parcels/${parcelId}`, { token: admin })).body.notifications;

before(async () => { await H.start(); admin = await H.adminToken(); d1 = await H.driverToken(1); });
after(() => H.stop());

test('Scenario 1: live tracking, dispatcher sync, notifications, no duplicates', async () => {
  const { parcel: p, tn } = await H.makeParcel(admin);
  assert.equal(p.status, 'assigned');
  const t0 = (await api(`/api/track/${p.token}`)).body;
  assert.equal(t0.trackingNumber, tn); assert.equal(t0.statusLabel, 'Assigned to Driver');
  assert.deepEqual(t0.timeline.map(x => x.label), ['Manifest Imported', 'Assigned to Driver']);
  assert.ok(t0.estimate, 'estimate present');
  for (const k of ['address', 'phone', 'email', 'driverName', 'recipientName']) assert.ok(!(k in t0), `public payload must not expose ${k}`);
  assert.ok(!JSON.stringify(t0).includes('1 Test Road') && !JSON.stringify(t0).includes('1234-5678') && !JSON.stringify(t0).includes('Minjun Kim') && !JSON.stringify(t0).includes('9000-'), 'driver full name and phone stay private');
  assert.equal((await step(d1, p.id, 'picked_up')).body.parcel.status, 'picked_up');
  const out = await step(d1, p.id, 'out_for_delivery'); const outEvent = out.body;
  assert.equal(outEvent.applied, true);
  const t1 = (await api(`/api/track/${p.token}`)).body;
  assert.equal(t1.status, 'out_for_delivery'); assert.equal(t1.timeline.at(-1).label, 'Out for Delivery');
  const board = (await api('/api/admin/board?date=all', { token: admin })).body; assert.equal(board.parcels.find(x => x.id === p.id).status, 'out_for_delivery');
  assert.ok(board.activity.some(a => a.parcelId === p.id && a.status === 'out_for_delivery'));
  const n1 = (await notifs(p.id)).filter(n => n.trigger === 'out_for_delivery');
  assert.equal(n1.length, 2); assert.deepEqual(n1.map(n => n.channel).sort(), ['email', 'sms']); assert.ok(n1.every(n => n.status === 'sent' && n.body.includes('/t/' + p.token)));
  // same event again (weak network retry) -> duplicate, nothing new
  const evId = eid('replay'); const first = await api('/api/driver/events', { method: 'POST', token: d1, body: { eventId: evId, parcelId: p.id, status: 'delivered', note: 'Left at door' } });
  assert.equal(first.body.applied, true);
  const again = await api('/api/driver/events', { method: 'POST', token: d1, body: { eventId: evId, parcelId: p.id, status: 'delivered', note: 'Left at door' } });
  assert.equal(again.body.duplicate, true); assert.equal(again.body.applied, false);
  // a different event id for the same step (double tap) is ignored too
  const dbl = await step(d1, p.id, 'delivered'); assert.equal(dbl.body.applied, false); assert.equal(dbl.body.ignored, true);
  const all = await notifs(p.id); assert.equal(all.filter(n => n.trigger === 'delivered').length, 2, 'exactly one SMS and one email for delivered');
  assert.equal(all.length, 2 /*imported*/ + 2 /*out*/ + 2 /*delivered*/);
  const t2 = (await api(`/api/track/${p.token}`)).body; assert.equal(t2.status, 'delivered'); assert.equal(t2.deliveryNote, 'Left at door'); assert.equal(t2.estimate, null);
  const hist = (await api(`/api/admin/parcels/${p.id}`, { token: admin })).body.events;
  assert.ok(hist.some(e => !e.applied && e.detail), 'ignored event is kept in history');
});

test('Scenario 2: failed delivery, reason, proof photo, report, retry', async () => {
  const { parcel: p } = await H.makeParcel(admin);
  await step(d1, p.id, 'picked_up'); await step(d1, p.id, 'out_for_delivery');
  assert.equal((await step(d1, p.id, 'failed')).status, 400, 'reason required');
  assert.equal((await step(d1, p.id, 'failed', { reason: 'Made up' })).status, 400);
  assert.equal((await step(d1, p.id, 'failed', { reason: 'Other' })).status, 400, 'Other needs a note');
  assert.equal((await step(d1, p.id, 'failed', { reason: 'Customer unavailable', photo: 'data:text/html;base64,PHNjcmlwdD4=' })).status, 400, 'non-image rejected');
  assert.equal((await step(d1, p.id, 'failed', { reason: 'Customer unavailable', photo: 'data:image/jpeg;base64,' + Buffer.from('<script>alert(1)</script>'.repeat(10)).toString('base64') })).status, 400, 'fake jpeg rejected');
  const huge = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(500 * 1024, 2)]).toString('base64');
  assert.equal((await step(d1, p.id, 'failed', { reason: 'Customer unavailable', photo: huge })).status, 413, 'oversized rejected');
  const bad = await step(d1, p.id, 'failed', { reason: 'Customer unavailable', note: 'Nobody home, left a card', photo: H.jpeg() });
  assert.equal(bad.status, 200); assert.equal(bad.body.parcel.status, 'failed'); assert.equal(bad.body.parcel.hasProof, true);
  const t = (await api(`/api/track/${p.token}`)).body;
  assert.equal(t.status, 'failed'); assert.equal(t.statusLabel, 'Failed Delivery'); assert.equal(t.failure.reason, 'Customer unavailable'); assert.equal(t.failure.note, 'Nobody home, left a card');
  assert.equal(t.timeline.at(-1).label, 'Failed Delivery'); assert.equal(t.timeline.at(-1).reason, 'Customer unavailable');
  const detail = (await api(`/api/admin/parcels/${p.id}`, { token: admin })).body;
  assert.equal(detail.parcel.failureReason, 'Customer unavailable'); assert.equal(detail.proofs.length, 1);
  const img = await fetch(H_BASE() + `/api/admin/proofs/${detail.proofs[0].id}`, { headers: { Authorization: 'Bearer ' + admin } }); assert.equal(img.headers.get('content-type'), 'image/jpeg');
  assert.equal((await fetch(H_BASE() + `/api/admin/proofs/${detail.proofs[0].id}`)).status, 401, 'proof needs admin login');
  assert.ok(detail.notifications.some(n => n.trigger === 'failed' && n.body.includes('Customer unavailable')));
  const rep = (await api('/api/admin/report', { token: admin })).body;
  assert.ok(rep.failed >= 1 && rep.failReasons['Customer unavailable'] >= 1); assert.ok(rep.drivers.find(d => d.name === 'Minjun Kim').failed >= 1);
  // retry workflow keeps the whole history
  const r = await api(`/api/admin/parcels/${p.id}/retry`, { method: 'POST', token: admin, body: {} });
  assert.equal(r.body.parcel.status, 'assigned'); assert.equal(r.body.parcel.attempt, 2);
  assert.equal((await api(`/api/admin/parcels/${p.id}/retry`, { method: 'POST', token: admin, body: {} })).status, 409, 'only failed parcels can be retried');
  const t2 = (await api(`/api/track/${p.token}`)).body; assert.ok(t2.timeline.some(x => x.label === 'Failed Delivery') && t2.timeline.at(-1).label.startsWith('Re-delivery scheduled'));
  await step(d1, p.id, 'picked_up'); await step(d1, p.id, 'out_for_delivery'); assert.equal((await step(d1, p.id, 'delivered')).body.parcel.status, 'delivered');
  const nots = await notifs(p.id); assert.equal(nots.filter(n => n.trigger === 'out_for_delivery').length, 4, 'second attempt notifies again (new event), 2 per attempt');
  const d2 = await H.driverToken(2); assert.equal((await step(d2, p.id, 'picked_up')).status, 403, 'other drivers cannot touch this parcel');
  assert.equal((await api(`/api/admin/parcels/${p.id}/assign`, { method: 'POST', token: admin, body: { driverId: 2 } })).status, 409, 'delivered parcels are locked');
});

const csvSample = `tracking_number,shop,order_ref,recipient,phone,email,address,description,weight,driver,due,date
CSV-1001,Blue Shop,O-1,Alice Kim,010-2000-1001,alice@example.com,"5 Pine St, Zone A",Books,1.2,,14:00,
CSV-1002,Blue Shop,O-2,Bob Lee,,bob@example.com,8 Pine St,Shoes,,Seoyeon Park,12:00-15:30,
CSV-1003,Blue Shop,O-3,,010-2000-1003,,9 Pine St,Hat,,,,
CSV-1001,Blue Shop,O-4,Dup Person,010-2000-1004,,10 Pine St,Cup,,,,
CSV-1005,Blue Shop,O-5,Eve Han,010-2000-1005,not-an-email,11 Pine St,Cup,,,,
CSV-1006,Blue Shop,O-6,Finn Oh,010-2000-1006,,12 Pine St,Cup,,Nobody Here,,
bad id!,Blue Shop,O-7,Gus Yu,010-2000-1007,,13 Pine St,Cup,,,,
CSV-1008,Blue Shop,O-8,Hana Jo,010-2000-1008,,14 Pine St,Cup,,,25:99,
`;
test('Scenario 3: CSV manifest validation, duplicates, assignment, progression', async () => {
  const r1 = (await api('/api/admin/manifest', { method: 'POST', token: admin, body: { filename: 'mf.csv', csv: csvSample } })).body;
  assert.equal(r1.totalRows, 8); assert.equal(r1.imported, 2); assert.deepEqual(r1.trackingNumbers.sort(), ['CSV-1001', 'CSV-1002']);
  assert.equal(r1.duplicates.length, 1); assert.match(r1.duplicates[0].message, /Duplicate tracking number CSV-1001.*row 2/);
  const msg = Object.fromEntries(r1.errors.map(e => [e.row, e.message]));
  assert.match(msg[4], /Recipient name is missing/); assert.match(msg[6], /Email "not-an-email" is not valid/); assert.match(msg[7], /Driver "Nobody Here" does not exist/);
  assert.match(msg[8], /not valid/); assert.match(msg[9], /not a valid time/);
  const r2 = (await api('/api/admin/manifest', { method: 'POST', token: admin, body: { filename: 'mf.csv', csv: csvSample } })).body;
  assert.equal(r2.imported, 0); assert.ok(r2.duplicates.some(d => /already exists/.test(d.message)), 'second upload reports existing tracking numbers');
  const board = (await api('/api/admin/board?date=all', { token: admin })).body;
  const a = board.parcels.find(x => x.trackingNumber === 'CSV-1001'), b = board.parcels.find(x => x.trackingNumber === 'CSV-1002');
  assert.equal(a.status, 'imported'); assert.equal(a.due, '14:00'); assert.equal(b.status, 'assigned'); assert.equal(b.driverName, 'Seoyeon Park'); assert.equal(b.due, '15:30');
  const as = await api(`/api/admin/parcels/${a.id}/assign`, { method: 'POST', token: admin, body: { driverId: 1 } }); assert.equal(as.body.parcel.status, 'assigned');
  const d1t = d1; const flow = ['picked_up', 'out_for_delivery', 'delivered'];
  assert.equal((await step(d1t, a.id, 'delivered')).status, 409, 'cannot skip steps');
  for (const s of flow) assert.equal((await step(d1t, a.id, s)).body.parcel.status, s);
  const ev = (await api(`/api/admin/parcels/${a.id}`, { token: admin })).body.events.filter(e => e.applied);
  assert.deepEqual(ev.map(e => e.status), ['imported', 'assigned', 'picked_up', 'out_for_delivery', 'delivered']);
  assert.ok(ev.every((e, i) => i === 0 || e.at >= ev[i - 1].at), 'timestamps never go backwards');
  const bulk = await api('/api/admin/bulk-assign', { method: 'POST', token: admin, body: { ids: [b.id], auto: true } }); assert.equal(bulk.status, 200);
});

test('Scenario 3b: XLSX manifest and file validation', async () => {
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('Manifest');
  ws.addRow(['Tracking Number', 'Shop', 'Recipient Name', 'Mobile', 'Email', 'Delivery Address', 'Description', 'Delivery Date', 'Time Window']);
  ws.addRow(['XLS-2001', 'Excel Shop', 'Dana Cho', '010-3000-2001', '', '3 Lake Ave', 'Lamp', new Date(), '16:00']);
  ws.addRow(['XLS-2002', 'Excel Shop', 'Evan Bae', '010-3000-2002', 'evan@example.com', '4 Lake Ave', 'Desk', '', '']);
  ws.addRow(['XLS-2003', 'Excel Shop', '', '', '', '5 Lake Ave', 'Chair', '', '']);
  const buf = Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
  const r = (await api('/api/admin/manifest', { method: 'POST', token: admin, body: { filename: 'shop.xlsx', data: buf, shop: 'Fallback Shop' } })).body;
  assert.equal(r.imported, 2); assert.equal(r.errors.length, 1); assert.match(r.errors[0].message, /Recipient name is missing/); assert.equal(r.errors[0].row, 4);
  assert.equal((await api('/api/admin/manifest', { method: 'POST', token: admin, body: { filename: 'x.exe', data: Buffer.from('MZ....').toString('base64') } })).status, 400);
  assert.equal((await api('/api/admin/manifest', { method: 'POST', token: admin, body: { filename: 'fake.xlsx', data: Buffer.from('not a zip').toString('base64') } })).status, 400);
  const nocol = await api('/api/admin/manifest', { method: 'POST', token: admin, body: { filename: 'a.csv', csv: 'foo,bar\n1,2' } }); assert.equal(nocol.status, 400); assert.match(nocol.body.error, /Missing required column/);
});

test('Concurrency: simultaneous duplicate and competing updates never lose or double-apply', async () => {
  const { parcel: p } = await H.makeParcel(admin);
  const same = eid('same'); const rs = await Promise.all(Array.from({ length: 12 }, () => api('/api/driver/events', { method: 'POST', token: d1, body: { eventId: same, parcelId: p.id, status: 'picked_up' } })));
  assert.ok(rs.every(r => r.status === 200)); assert.equal(rs.filter(r => r.body.applied).length, 1); assert.equal(rs.filter(r => r.body.duplicate).length, 11);
  const rs2 = await Promise.all(Array.from({ length: 8 }, () => step(d1, p.id, 'out_for_delivery')));
  assert.equal(rs2.filter(r => r.body.applied).length, 1, 'only one of many simultaneous taps wins');
  const detail = (await api(`/api/admin/parcels/${p.id}`, { token: admin })).body;
  assert.equal(detail.events.filter(e => e.applied && e.status === 'out_for_delivery').length, 1);
  assert.equal(detail.events.filter(e => !e.applied).length, 7, 'the losers are kept as ignored history rows');
  assert.equal(detail.notifications.filter(n => n.trigger === 'out_for_delivery').length, 2);
  // two imports of the same tracking number at the same time
  const row = { tracking_number: 'RACE-1', recipient: 'Race Test', phone: '010-9999-0001', address: '1 Race Rd', shop: 'Race Shop' };
  const imps = await Promise.all([1, 2, 3, 4].map(() => api('/api/admin/manifest', { method: 'POST', token: admin, body: { rows: [row] } })));
  assert.equal(imps.reduce((n, r) => n + r.body.imported, 0), 1, 'exactly one concurrent import wins');
});

test('Security: authentication, authorization, rate limit, headers', async () => {
  for (const [m, p] of [['GET', '/api/admin/board'], ['GET', '/api/admin/report'], ['GET', '/api/admin/notifications'], ['POST', '/api/admin/manifest'], ['GET', '/api/driver/parcels'], ['POST', '/api/driver/events']]) assert.equal((await api(p, { method: m })).status, 401, `${m} ${p} needs login`);
  assert.equal((await api('/api/admin/board', { token: d1 })).status, 401, 'driver token cannot open admin APIs');
  assert.equal((await api('/api/driver/parcels', { token: admin })).status, 401, 'admin token is not a driver token');
  assert.equal((await api('/api/admin/board', { token: admin + 'x' })).status, 401, 'tampered token rejected');
  const r = await api('/api/auth/login', { method: 'POST', body: { role: 'admin', username: 'admin', password: 'wrong' } }); assert.equal(r.status, 401);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff'); assert.match(r.headers.get('content-security-policy'), /script-src 'self'/); assert.equal(r.headers.get('x-frame-options'), 'DENY');
  let last; for (let i = 0; i < 12; i++) last = await api('/api/auth/login', { method: 'POST', body: { role: 'driver', driverId: 3, pin: '0000' } }); assert.equal(last.status, 429);
  const missing = await api('/api/track/does-not-exist'); assert.equal(missing.status, 404);
  const { parcel: p } = await H.makeParcel(admin, { phone: '010-7777-4321' });
  assert.equal((await api('/api/lookup', { method: 'POST', body: { tracking: p.trackingNumber, phone4: '9999' } })).status, 404);
  assert.equal((await api('/api/lookup', { method: 'POST', body: { tracking: p.trackingNumber, phone4: '4321' } })).body.token, p.token);
});

test('Report: selectable date and sample/real separation', async () => {
  const rep = (await api('/api/admin/report', { token: admin })).body;
  assert.ok(rep.totalImported >= 6 && rep.assigned >= 5 && rep.delivered >= 2); assert.ok(rep.successRate >= 0 && rep.manifests.uploads >= 1);
  const other = (await api('/api/admin/report?date=2020-01-01', { token: admin })).body; assert.equal(other.totalImported, 0);
  assert.equal((await api('/api/admin/report?scope=sample', { token: admin })).body.totalImported, 0, 'no sample data was created in this test run');
  const csv = await fetch(H_BASE() + '/api/admin/report.csv', { headers: { Authorization: 'Bearer ' + admin } }); assert.match(await csv.text(), /tracking_number,shop/);
});
function H_BASE() { return H.baseUrl(); }
