'use strict';
const test = require('node:test'), assert = require('node:assert');
const h = require('./helpers');
const { dateStr } = require('../lib/time');
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const nextWorkday = () => { let d = addDays(dateStr(), 2); while ([0].includes(new Date(d + 'T00:00:00Z').getUTCDay())) d = addDays(d, 1); return d; };
const body = (o = {}) => ({ requestId: 'req-' + Math.random().toString(36).slice(2, 12), service: 'dom_std', contents: 'Books', declaredValue: 40,
  sender: { name: 'Hana Kim', phone: '010-1234-5678', email: 'hana@example.com', address: '12 Haeundae-ro', city: 'Busan', postal: '48058', country: 'KR' },
  receiver: { name: 'Minho Park', phone: '010-9876-5432', email: 'minho@example.com', address: '5 Teheran-ro', city: 'Seoul', postal: '06133', country: 'KR' },
  packages: [{ type: 'small', weightKg: 2, length: 25, width: 20, height: 15, qty: 1 }], pickup: { type: 'residential', date: nextWorkday(), slot: '09:00-12:00', instructions: 'Ring the bell' }, ...o });
test('v8 phase B: booking, pickup lifecycle, tracking, notifications, hidden-until-collected, idempotency', async () => {
  await h.start();
  try {
    const A = await h.adminToken();
    // slots
    const sl = (await h.api('/api/pickup/slots?date=' + nextWorkday())).body; assert.equal(sl.available, true); assert.equal(sl.slots.length, 3);
    assert.equal((await h.api('/api/pickup/slots?date=2001-01-01')).status, 400);
    // TEST 1: book, price from server, tracking number
    const b = body(); const r = await h.api('/api/bookings', { method: 'POST', body: b }); assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.match(r.body.trackingNumber, /^SR-\d{6}-[A-Z0-9]{6}$/); assert.ok(r.body.price.total > 0); assert.equal(r.body.pickup.status, 'requested'); assert.equal(r.body.indicative, false);
    // idempotent: same request id returns the same booking, no second parcel
    const again = await h.api('/api/bookings', { method: 'POST', body: b }); assert.equal(again.body.duplicate, true); assert.equal(again.body.trackingNumber, r.body.trackingNumber);
    assert.equal((await h.db.query("SELECT count(*)::int n FROM parcels WHERE source='booking'")).rows[0].n, 1);
    // client cannot choose the price: unknown service rejected, international not yet bookable
    assert.equal((await h.api('/api/bookings', { method: 'POST', body: body({ service: 'bulk' }) })).status, 400);
    assert.equal((await h.api('/api/bookings', { method: 'POST', body: body({ receiver: { ...b.receiver, country: 'US' } }) })).status, 400);
    assert.equal((await h.api('/api/bookings', { method: 'POST', body: body({ sender: { ...b.sender, phone: '1' } }) })).status, 400);
    // notifications: booking confirmation to sender and receiver, once each per channel
    const n1 = (await h.db.query("SELECT trigger_status, channel FROM notifications ORDER BY id")).rows; assert.equal(n1.filter(x => x.trigger_status === 'booked').length, 2); assert.equal(n1.filter(x => x.trigger_status === 'booked_receiver').length, 2);
    // tracking works without login, by link and by sender/receiver phone digits
    const tok = r.body.token, t0 = (await h.api('/api/track/' + tok)).body; assert.equal(t0.booking, true); assert.equal(t0.pickup.status, 'requested'); assert.equal(t0.route.from, 'Busan'); assert.equal(t0.route.to, 'Seoul'); assert.ok(!JSON.stringify(t0).includes('12 Haeundae-ro'), 'address is private');
    assert.match(t0.statusLabel, /Pickup requested/); assert.equal(t0.timeline[0].label, 'Booking confirmed');
    for (const d of ['5678', '5432']) assert.equal((await h.api('/api/lookup', { method: 'POST', body: { tracking: r.body.trackingNumber, phone4: d } })).status, 200);
    // not on the delivery board until collected
    const today = dateStr(), pid = r.body.pickup.id, parcelId = (await h.db.query('SELECT id FROM parcels WHERE tracking_number=$1', [r.body.trackingNumber])).rows[0].id;
    let board = (await h.api(`/api/admin/board?date=all&scope=all`, { token: A })).body; assert.ok(!board.parcels.some(p => p.id === parcelId), 'uncollected booking hidden from delivery board'); assert.equal(board.pickupsOpen, 1);
    assert.equal((await h.api(`/api/admin/parcels/${parcelId}/assign`, { method: 'POST', token: A, body: { driverId: 1 } })).status, 409, 'cannot assign delivery before pickup');
    // TEST 4: admin lists, confirms, assigns a pickup person, marks picked up
    assert.equal((await h.api('/api/admin/pickups')).status, 401);
    const list = (await h.api('/api/admin/pickups?status=open', { token: A })).body; assert.equal(list.pickups.length, 1); assert.equal(list.pickups[0].parcels[0].tracking, r.body.trackingNumber);
    const act = (a, x = {}) => h.api(`/api/admin/pickups/${pid}/action`, { method: 'POST', token: A, body: { action: a, ...x } });
    assert.equal((await act('picked_up')).status, 409, 'cannot skip steps'); assert.equal((await act('confirm')).status, 200); assert.equal((await act('confirm')).status, 409, 'repeat is rejected');
    assert.equal((await act('assign', {})).status, 400); assert.equal((await act('assign', { driverId: 1 })).status, 200);
    // TEST 6: failed pickup with reason, then reschedule, assign again
    assert.equal((await act('failed', {})).status, 400, 'reason required'); assert.equal((await act('failed', { reason: 'Sender not available' })).status, 200);
    const t1 = (await h.api('/api/track/' + tok)).body; assert.equal(t1.pickup.status, 'failed'); assert.equal(t1.pickup.reason, 'Sender not available');
    const nd = addDays(nextWorkday(), 1), nd2 = [0].includes(new Date(nd + 'T00:00:00Z').getUTCDay()) ? addDays(nd, 1) : nd;
    assert.equal((await act('reschedule', { date: nd2, slot: '12:00-15:00' })).status, 200); const pk2 = (await h.api('/api/admin/pickups/' + pid, { token: A })).body; assert.equal(pk2.pickup.status, 'rescheduled'); assert.equal(pk2.pickup.attempt, 2); assert.equal(pk2.pickup.date, nd2);
    assert.equal((await act('assign', { driverId: 2 })).status, 200); assert.equal((await act('enroute')).status, 200);
    const done = await act('picked_up', { requestId: 'tap-1' }); assert.equal(done.status, 200); assert.equal((await act('picked_up', { requestId: 'tap-1' })).body.duplicate, true, 'double tap safe');
    // TEST 5-ish: customer sees pickup done, parcel now on the board and assignable
    const t2 = (await h.api('/api/track/' + tok)).body; assert.equal(t2.pickup.status, 'picked_up'); assert.match(t2.statusLabel, /Collected/); assert.ok(t2.timeline.some(x => x.label === 'Pickup: Picked up'));
    board = (await h.api(`/api/admin/board?date=all&scope=all`, { token: A })).body; assert.ok(board.parcels.some(p => p.id === parcelId)); assert.equal(board.pickupsOpen, 0);
    assert.equal((await h.api(`/api/admin/parcels/${parcelId}/assign`, { method: 'POST', token: A, body: { driverId: 1 } })).status, 200);
    // notification counts: no duplicates per event
    const n2 = (await h.db.query("SELECT trigger_status, count(*)::int n FROM notifications GROUP BY 1")).rows, c = Object.fromEntries(n2.map(x => [x.trigger_status, x.n]));
    assert.equal(c.pickup_confirmed, 2); assert.equal(c.pickup_failed, 2); assert.equal(c.pickup_rescheduled, 2); assert.equal(c.pickup_done, 2); assert.equal(c.dispatched, 2);
    // audit trail + history
    const logs = (await h.db.query("SELECT action FROM audit_logs")).rows.map(x => x.action); for (const a of ['pickup.confirm', 'pickup.assign', 'pickup.failed', 'pickup.reschedule', 'pickup.picked_up']) assert.ok(logs.includes(a), a);
    assert.ok(pk2.events.length >= 5);
    // capacity: a slot at capacity refuses new bookings
    await h.api('/api/admin/rates/settings', { method: 'PUT', token: A, body: { pickup_capacity: 1 } });
    const full = await h.api('/api/bookings', { method: 'POST', body: body({ pickup: { type: 'office', date: nd2, slot: '12:00-15:00' }, sender: { ...b.sender, name: 'Other Sender', phone: '010-2222-3333' } }) }); assert.equal(full.status, 409);
    // existing manifest flow untouched: a manifest parcel still appears
    const imp = (await h.api('/api/admin/manifest', { method: 'POST', token: A, body: { filename: 'm.csv', rows: [{ tracking_number: 'MAN-1001', shop: 'Shop', recipient: 'Kim', phone: '010-1111-2222', address: '1 St', date: today }] } })).body; assert.equal(imp.imported, 1);
    board = (await h.api(`/api/admin/board?date=${today}&scope=all`, { token: A })).body; assert.ok(board.parcels.some(p => p.trackingNumber === 'MAN-1001'));
  } finally { await h.stop(); }
});
