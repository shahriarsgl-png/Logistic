'use strict';
const test = require('node:test'), assert = require('node:assert');
const h = require('./helpers');
const { dateStr } = require('../lib/time');
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const nextWorkday = () => { let d = addDays(dateStr(), 2); while (new Date(d + 'T00:00:00Z').getUTCDay() === 0) d = addDays(d, 1); return d; };
const sender = { name: 'Hana Kim', phone: '010-1234-5678', email: 'hana@example.com', address: '12 Haeundae-ro', city: 'Busan', postal: '48058', country: 'KR' };
const receiver = { name: 'Minho Park', phone: '010-9876-5432', email: 'minho@example.com', address: '5 Teheran-ro', city: 'Seoul', postal: '06133', country: 'KR' };
test('drivers see their assigned customer pickups and can complete them', async () => {
  await h.start();
  try {
    const J = (p, o = {}) => h.api(p, o), A = await h.adminToken();
    const b = await J('/api/bookings', { method: 'POST', body: { requestId: 'r-' + Math.random().toString(36).slice(2, 12), service: 'dom_std', contents: 'Books', declaredValue: 40, sender, receiver, packages: [{ type: 'small', weightKg: 2, length: 25, width: 20, height: 15, qty: 1 }], pickup: { type: 'residential', date: nextWorkday(), slot: '09:00-12:00' } } });
    assert.equal(b.status, 200, JSON.stringify(b.body));
    const pk = (await J('/api/admin/pickups?status=open', { token: A })).body.pickups[0]; assert.ok(pk);
    const trk = b.body.parcel ? b.body.parcel.trackingNumber : null;
    const w0 = (await J('/api/admin/board?date=all', { token: A })).body; assert.equal(w0.awaiting.length, 1, 'new booking shows as awaiting pickup'); assert.equal(w0.awaiting[0].sender, 'Hana Kim'); assert.equal(w0.parcels.length, 0, 'but not as a delivery parcel');
    const D1 = await h.driverToken(1), D2 = await h.driverToken(2);
    assert.equal((await J('/api/driver/pickups', { token: D1 })).body.pickups.length, 0, 'nothing before assignment');
    // booked parcels stay out of the delivery list until collected
    assert.equal((await J('/api/driver/parcels', { token: D1 })).body.parcels.length, 0);
    assert.equal((await J('/api/admin/pickups/' + pk.id + '/action', { method: 'POST', token: A, body: { action: 'assign', driverId: 1 } })).status, 200);
    const mine = (await J('/api/driver/pickups', { token: D1 })).body.pickups; assert.equal(mine.length, 1); assert.equal(mine[0].contactName, 'Hana Kim'); assert.equal(mine[0].parcels.length, 1); assert.ok(mine[0].parcels[0].tracking);
    assert.equal((await J('/api/driver/pickups', { token: D2 })).body.pickups.length, 0, 'other drivers do not see it');
    assert.equal((await J('/api/driver/pickups/' + pk.id, { method: 'POST', token: D2, body: { action: 'picked_up' } })).status, 404);
    assert.equal((await J('/api/driver/pickups/' + pk.id, { method: 'POST', token: D1, body: { action: 'assign' } })).status, 400, 'drivers cannot assign');
    assert.equal((await J('/api/driver/pickups')).status, 401);
    assert.equal((await J('/api/driver/pickups/' + pk.id, { method: 'POST', token: D1, body: { action: 'failed' } })).status, 400, 'failure needs a reason');
    assert.equal((await J('/api/driver/pickups/' + pk.id, { method: 'POST', token: D1, body: { action: 'enroute' } })).body.pickup.status, 'enroute');
    const done = await J('/api/driver/pickups/' + pk.id, { method: 'POST', token: D1, body: { action: 'picked_up', requestId: 'dup-1' } }); assert.equal(done.body.pickup.status, 'picked_up');
    assert.equal((await J('/api/driver/pickups/' + pk.id, { method: 'POST', token: D1, body: { action: 'picked_up', requestId: 'dup-1' } })).body.duplicate, true, 'retry is safe');
    assert.equal((await J('/api/driver/pickups', { token: D1 })).body.pickups[0].status, 'picked_up', 'finished pickups stay visible for 24h');
    assert.equal((await J('/api/admin/board?date=all', { token: A })).body.awaiting.length, 0, 'collected parcels leave the awaiting list');
    // after collection the parcel appears in the admin parcel list
    const list = (await J('/api/admin/board?date=all', { token: A })).body.parcels; assert.ok(list.some(p => p.trackingNumber === mine[0].parcels[0].tracking), 'parcel visible after pickup');
  } finally { await h.stop(); }
});
