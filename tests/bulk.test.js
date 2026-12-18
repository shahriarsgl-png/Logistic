'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const h = require('./helpers');
const { dateStr } = require('../lib/time');
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const nextWorkday = () => { let d = addDays(dateStr(), 2); while (new Date(d + 'T00:00:00Z').getUTCDay() === 0) d = addDays(d, 1); return d; };
const S = p => fs.readFileSync(path.join(__dirname, '..', 'public', 'sample', p));
const sender = { name: 'Partner Shop', phone: '010-1111-2222', email: 'shop@example.com', address: '1 Market St', city: 'Busan', postal: '48058' };
test('v14 phase C2: bulk booking from CSV and Excel, validation report, one shared pickup, idempotency', async () => {
  await h.start();
  try {
    const A = await h.adminToken(), date = nextWorkday();
    const prev = (o) => h.api('/api/bulk/preview', { method: 'POST', body: { sender, pickupDate: date, ...o } });
    // CSV template: 3 valid rows, standard by default, express row stays express
    let r = await prev({ filename: 'bulk-template.csv', csv: S('bulk-template.csv').toString('utf8') }); assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.valid.length, 3); assert.equal(r.body.rejected.length, 0); assert.deepEqual(r.body.valid.map(x => x.serviceCode), ['dom_std', 'dom_std', 'dom_exp']); assert.ok(r.body.valid.every(x => x.price > 0));
    assert.equal(r.body.summary.count, 3); assert.equal(Math.round((r.body.summary.parcelsTotal + r.body.summary.pickupFee) * 100) / 100, r.body.summary.total);
    // Excel template works the same
    const x = await prev({ filename: 'bulk-template.xlsx', data: S('bulk-template.xlsx').toString('base64') }); assert.equal(x.status, 200, JSON.stringify(x.body)); assert.equal(x.body.valid.length, 3);
    // error file: row-numbered messages, good rows still priced
    const e = await prev({ filename: 'bulk-with-errors.csv', csv: S('bulk-with-errors.csv').toString('utf8') }); assert.equal(e.status, 200); assert.equal(e.body.valid.length, 3); assert.equal(e.body.rejected.length, 1);
    assert.equal(e.body.rejected[0].row, 5); assert.match(e.body.rejected[0].message, /Recipient name is missing/); assert.match(e.body.rejected[0].message, /Email/); assert.match(e.body.rejected[0].message, /Weight/); assert.match(e.body.rejected[0].message, /Service "fast"/); assert.match(e.body.rejected[0].message, /Duplicate reference/);
    // structural problems
    assert.equal((await prev({ csv: 'name,phone\nA,1' })).status, 400, 'missing columns'); assert.equal((await prev({ filename: 'x.csv' })).status, 400, 'no file'); assert.equal((await prev({ filename: 'x.exe', data: Buffer.from('MZ').toString('base64') })).status, 400);
    assert.equal((await h.api('/api/bulk/preview', { method: 'POST', body: { csv: S('bulk-template.csv').toString('utf8'), sender: { name: 'x' } } })).status, 400, 'pickup city and postal needed');
    // 5 or more rows choose Business Bulk automatically, and it is cheaper than standard
    const head = 'recipient_name,recipient_phone,recipient_email,address,city,postal_code,weight_kg\n', many = Array.from({ length: 6 }, (_, i) => `R${i},010-5555-000${i},r${i}@example.com,${i} Road,Seoul,06133,2`).join('\n');
    const b6 = (await prev({ csv: head + many })).body; assert.ok(b6.valid.every(v => v.serviceCode === 'bulk'), JSON.stringify(b6.valid.map(v => v.serviceCode)));
    const b2 = (await prev({ csv: head + many.split('\n').slice(0, 2).join('\n') })).body; assert.ok(b2.valid.every(v => v.serviceCode === 'dom_std')); assert.ok(b6.valid[0].price < b2.valid[0].price, 'bulk rate is cheaper');
    assert.equal((await prev({ csv: head + 'A,010-1,a@example.com,1 Rd,Seoul,06133,2\nB,010-5555-0001,b@example.com,2 Rd,Seoul,06133,2' })).body.valid.length, 1, 'short phone rejected');
    // booking
    const pickup = { type: 'business', date, slot: '09:00-12:00', instructions: 'Loading bay' }, rows = e.body.valid.concat(e.body.rejected.length ? [] : []), key = 'bulk-' + Math.random().toString(36).slice(2, 12);
    const book = (o = {}) => h.api('/api/bulk/book', { method: 'POST', body: { requestId: key, filename: 'bulk-with-errors.csv', sender, pickup, rows: e.body.valid, ...o } });
    assert.equal((await book({ requestId: 'short' })).status, 400); assert.equal((await book({ rows: [] })).status, 400);
    assert.equal((await book({ rows: e.body.valid.concat([{ row: 5, raw: { _row: 5, recipient: '', phone: '1' } }]) })).status, 400, 'invalid rows need the skip choice');
    assert.equal((await book({ pickup: { ...pickup, slot: '01:00-02:00' } })).status, 409, 'bad slot');
    assert.equal((await book({ sender: { ...sender, email: '' } })).status, 400, 'sender email required');
    const ok = await book({ rows: e.body.valid.concat([{ row: 5, raw: { _row: 5, recipient: '', phone: '1' } }]), skipInvalid: true }); assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.count, 3); assert.equal(ok.body.skipped, 1); assert.match(ok.body.ref, /^BK-\d{6}-[A-F0-9]{6}$/); assert.equal(ok.body.parcels.length, 3); assert.equal(ok.body.total, e.body.summary.total, 'server price equals the previewed price');
    assert.equal((await book()).body.duplicate, true, 'same request id never books twice'); assert.equal((await h.db.query("SELECT count(*)::int n FROM parcels WHERE batch_id IS NOT NULL")).rows[0].n, 3);
    // one pickup for all parcels, hidden from delivery planning until collected
    const pk = (await h.api('/api/admin/pickups?status=open', { token: A })).body.pickups; assert.equal(pk.length, 1); assert.equal(pk[0].parcels.length, 3); assert.equal(pk[0].packages, 3);
    const board = (await h.api('/api/admin/board?date=all&scope=all', { token: A })).body; assert.equal(board.parcels.length, 0);
    // every parcel is trackable, receivers and sender are notified once
    for (const p of ok.body.parcels) { const t = (await h.api('/api/track/' + p.trackUrl.split('/t/')[1])).body; assert.equal(t.booking, true); assert.equal(t.pickup.status, 'requested'); }
    const n = (await h.db.query('SELECT trigger_status, channel FROM notifications')).rows; assert.equal(n.filter(x => x.trigger_status === 'bulk_booked').length, 2); assert.equal(n.filter(x => x.trigger_status === 'booked_receiver').length, 6);
    // after pickup the parcels stay hidden only while uncollected
    const act = a => h.api(`/api/admin/pickups/${pk[0].id}/action`, { method: 'POST', token: A, body: { action: a, requestId: h.eid('a'), driverId: 1 } });
    await act('confirm'); await act('assign'); assert.equal((await act('picked_up')).status, 200);
    assert.equal((await h.api('/api/admin/board?date=all&scope=all', { token: A })).body.parcels.length, 3);
    // a full slot blocks further bulk bookings
    await h.db.query("UPDATE settings SET value='1' WHERE key='rate.pickup_capacity'"); await h.db.query("INSERT INTO settings(key,value) VALUES ('rate.pickup_capacity','1') ON CONFLICT (key) DO UPDATE SET value='1'");
    assert.equal((await book({ requestId: 'bulk-' + Math.random().toString(36).slice(2, 12) })).status, 409, 'slot is full');
  } finally { await h.stop(); }
});
