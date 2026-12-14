'use strict';
const test = require('node:test'), assert = require('node:assert');
const h = require('./helpers');
const { dateStr } = require('../lib/time');
test('v4 features: driver on tracking page, rating, notification preference, delay alert, 7-day trend', async () => {
  const base = await h.start(); process.env.CUSTOMER_HOTLINE = '+82 51-000-1001';
  try {
    const A = await h.adminToken(), D = await h.driverToken(1);
    const { parcel } = await h.makeParcel(A, { due: '00:01' });
    await h.db.query("UPDATE parcels SET due_time = '00:01' WHERE id = $1", [parcel.id]);
    await h.db.query("UPDATE parcels SET driver_id = NULL, status = 'imported' WHERE id = $1", [parcel.id]);
    // 1. driver name and phone only after assignment
    const t0 = (await h.api('/api/track/' + parcel.token)).body; assert.equal(t0.driver, null);
    await h.api(`/api/admin/parcels/${parcel.id}/assign`, { method: 'POST', token: A, body: { driverId: 1 } });
    const t1 = (await h.api('/api/track/' + parcel.token)).body; assert.ok(t1.driver && t1.driver.name && !t1.driver.name.includes(' '), 'first name only'); assert.deepEqual(Object.keys(t1.driver), ['name'], "driver's phone is never public");
    // 2. delay alert: one message per channel, idempotent
    const svc = require('../lib/service'), n1 = await svc.alertDelays(base), n2 = await svc.alertDelays(base);
    assert.ok(n1 >= 2, 'sms and email sent: ' + n1); assert.equal(n2, 0, 'second run sends nothing');
    const nt = (await h.db.query("SELECT body FROM notifications WHERE parcel_id = $1 AND trigger_status = 'delayed'", [parcel.id])).rows;
    assert.ok(nt.length === 2 && nt.every(x => x.body.includes('+82 51-000-1001') && x.body.includes('/t/' + parcel.token)), 'delay text has hotline and link');
    // 3. notification preference
    assert.equal((await h.api(`/api/track/${parcel.token}/prefs`, { method: 'POST', body: { pref: 'bogus' } })).status, 400);
    assert.equal((await h.api(`/api/track/${parcel.token}/prefs`, { method: 'POST', body: { pref: 'sms' } })).status, 200);
    const before = (await h.db.query('SELECT count(*)::int n FROM notifications WHERE parcel_id = $1', [parcel.id])).rows[0].n;
    for (const [i, st] of ['picked_up', 'out_for_delivery'].entries()) await h.api('/api/driver/events', { method: 'POST', token: D, body: { eventId: h.eid('p'), parcelId: parcel.id, status: st } });
    const after = (await h.db.query("SELECT channel FROM notifications WHERE parcel_id = $1 AND trigger_status = 'out_for_delivery'", [parcel.id])).rows;
    assert.deepEqual(after.map(x => x.channel), ['sms'], 'only SMS after customer chose SMS only'); assert.ok(before >= 2);
    // 4. rating only after delivery, saved, shown to dispatcher and in report
    assert.equal((await h.api(`/api/track/${parcel.token}/rate`, { method: 'POST', body: { rating: 5 } })).status, 400, 'cannot rate before delivery');
    await h.api('/api/driver/events', { method: 'POST', token: D, body: { eventId: h.eid('d'), parcelId: parcel.id, status: 'delivered', note: 'ok' } });
    assert.equal((await h.api(`/api/track/${parcel.token}/rate`, { method: 'POST', body: { rating: 9 } })).status, 400, 'invalid stars');
    assert.equal((await h.api(`/api/track/${parcel.token}/rate`, { method: 'POST', body: { rating: 4, comment: 'Fast!' } })).status, 200);
    const t2 = (await h.api('/api/track/' + parcel.token)).body; assert.equal(t2.rating.value, 4); assert.equal(t2.driver, null, 'driver hidden once delivered');
    const det = (await h.api('/api/admin/parcels/' + parcel.id, { token: A })).body; assert.equal(det.parcel.rating, 4);
    const rep = (await h.api('/api/admin/report?date=' + dateStr(), { token: A })).body;
    assert.equal(rep.rating.avg, 4); assert.equal(rep.trend.length >= 1, true); assert.equal(rep.trend[rep.trend.length - 1].delivered, 1);
  } finally { delete process.env.CUSTOMER_HOTLINE; await h.stop(); }
});
