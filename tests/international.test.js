'use strict';
const test = require('node:test'), assert = require('node:assert');
const h = require('./helpers');
const { dateStr } = require('../lib/time');
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const nextWorkday = () => { let d = addDays(dateStr(), 2); while (new Date(d + 'T00:00:00Z').getUTCDay() === 0) d = addDays(d, 1); return d; };
const customs = (o = {}) => ({ contentType: 'gift', incoterm: 'DAP', accepted: true, items: [{ description: 'Cotton t-shirt', qty: 2, unitValue: 15, originCountry: 'KR', hsCode: '6109.10' }], ...o });
const body = (o = {}) => ({ requestId: 'req-' + Math.random().toString(36).slice(2, 12), service: 'intl_exp', contents: 'Clothes',
  sender: { name: 'Hana Kim', phone: '010-1234-5678', email: 'hana@example.com', address: '12 Haeundae-ro', city: 'Busan', postal: '48058', country: 'KR' },
  receiver: { name: 'Emily Stone', phone: '+1 212 555 0100', email: 'emily@example.com', address: '5 Madison Ave', city: 'New York', postal: '10001', country: 'US' },
  packages: [{ type: 'small', weightKg: 2, length: 25, width: 20, height: 15, qty: 1 }], pickup: { type: 'residential', date: nextWorkday(), slot: '09:00-12:00' }, customs: customs(), ...o });
test('v13 phase C1: international booking, customs declaration, milestones', async () => {
  await h.start();
  try {
    const A = await h.adminToken(), post = (b) => h.api('/api/bookings', { method: 'POST', body: b });
    const meta = (await h.api('/api/intl/meta')).body; assert.ok(meta.contentTypes.gift); assert.ok(meta.restricted.length >= 5);
    // validation
    assert.equal((await post(body({ customs: undefined }))).status, 400, 'customs required');
    assert.equal((await post(body({ customs: customs({ accepted: false }) }))).status, 400, 'declaration must be accepted');
    assert.equal((await post(body({ customs: customs({ items: [{ description: 'Lithium battery pack', qty: 1, unitValue: 20, originCountry: 'KR' }] }) }))).status, 400, 'restricted goods');
    assert.equal((await post(body({ customs: customs({ items: [{ description: 'Shirt', qty: 0, unitValue: 20, originCountry: 'KR' }] }) }))).status, 400);
    assert.equal((await post(body({ customs: customs({ items: [{ description: 'Shirt', qty: 1, unitValue: 0, originCountry: 'KR' }] }) }))).status, 400, 'zero value goods');
    assert.equal((await post(body({ customs: customs({ contentType: 'commercial' }) }))).status, 400, 'commercial needs tax id');
    assert.equal((await post(body({ receiver: { ...body().receiver, phone: '', email: 'e@x.com' } }))).status, 400, 'receiver phone needed');
    assert.equal((await post(body({ sender: { ...body().sender, country: 'JP' } }))).status, 400, 'collected in home country only');
    assert.equal((await post(body({ service: 'dom_std' }))).status, 400, 'domestic service not valid abroad');
    // book
    const b = body(), r = await post(b); assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.international, true); assert.equal(r.body.customs.total, 30); assert.ok(r.body.price.breakdown.some(x => /Customs/.test(x.label)));
    assert.equal((await post(b)).body.duplicate, true, 'idempotent');
    const par = (await h.db.query('SELECT * FROM parcels WHERE tracking_number = $1', [r.body.trackingNumber])).rows[0], id = par.id;
    assert.equal(par.shipment_type, 'international'); assert.equal(Number(par.declared_value), 30); assert.match(par.address, /US$/);
    assert.equal((await h.db.query('SELECT count(*)::int n FROM customs_declarations WHERE parcel_id = $1', [id])).rows[0].n, 1);
    // never on the local delivery board, cannot be assigned to a local driver
    const pid = r.body.pickup.id, act = (a, x = {}) => h.api(`/api/admin/pickups/${pid}/action`, { method: 'POST', token: A, body: { action: a, requestId: h.eid('a'), ...x } });
    let board = (await h.api('/api/admin/board?date=all&scope=all', { token: A })).body; assert.ok(!board.parcels.some(p => p.id === id));
    // milestones need collection first
    const ms = (code, x = {}, rid) => h.api(`/api/admin/parcels/${id}/milestone`, { method: 'POST', token: A, body: { code, requestId: rid || h.eid('m'), ...x } });
    assert.equal((await ms('export_processing')).status, 409, 'not collected yet');
    assert.equal((await h.api(`/api/admin/parcels/${id}/milestone`, { method: 'POST', body: { code: 'delivered' } })).status, 401);
    await act('confirm'); await act('assign', { driverId: 1 }); await act('picked_up');
    board = (await h.api('/api/admin/board?date=all&scope=all', { token: A })).body; assert.ok(!board.parcels.some(p => p.id === id), 'still hidden after pickup');
    assert.equal((await h.api(`/api/admin/parcels/${id}/assign`, { method: 'POST', token: A, body: { driverId: 1 } })).status, 409);
    let t = (await h.api('/api/track/' + r.body.token)).body; assert.equal(t.statusLabel, 'Collected, awaiting export processing'); assert.equal(t.international.customs.totalValue, 30); assert.equal(t.international.to.countryName, 'United States'); assert.ok(!JSON.stringify(t).includes('5 Madison Ave'));
    // state machine
    assert.equal((await ms('delivered')).status, 409, 'cannot skip'); assert.equal((await ms('nonsense')).status, 400);
    assert.equal((await ms('export_processing')).status, 200);
    const dup = h.eid('dup'); assert.equal((await ms('departed_origin', {}, dup)).status, 200); assert.equal((await ms('departed_origin', {}, dup)).body.duplicate, true);
    assert.equal((await ms('in_transit')).status, 200); assert.equal((await ms('arrived_destination')).status, 200); assert.equal((await ms('customs_clearance')).status, 200);
    assert.equal((await ms('customs_hold')).status, 400, 'hold needs a reason');
    assert.equal((await ms('customs_hold', { reason: 'Additional documents required', note: 'Invoice requested' })).status, 200);
    t = (await h.api('/api/track/' + r.body.token)).body; assert.equal(t.statusLabel, 'Held by customs'); assert.equal(t.international.hold.reason, 'Additional documents required');
    let d = (await h.api(`/api/admin/parcels/${id}`, { token: A })).body.international; assert.deepEqual(d.next.map(x => x.code).sort(), ['customs_clearance', 'returned']);
    assert.equal((await ms('customs_cleared')).status, 409, 'must resume first');
    assert.equal((await ms('customs_clearance')).status, 200); assert.equal((await ms('customs_cleared')).status, 200); assert.equal((await ms('handed_local')).status, 200);
    assert.equal((await ms('delivery_failed')).status, 400); assert.equal((await ms('delivery_failed', { reason: 'Receiver not available' })).status, 200); assert.equal((await ms('handed_local')).status, 200);
    assert.equal((await ms('delivered')).status, 200);
    assert.equal((await ms('returned')).status, 409, 'finished');
    t = (await h.api('/api/track/' + r.body.token)).body; assert.equal(t.status, 'delivered'); assert.equal(t.statusLabel, 'Delivered'); assert.ok(t.timeline.some(x => x.label === 'Held by customs' && x.reason)); assert.ok(t.timeline.length >= 12);
    // notifications: sender gets key updates, once; receiver gets delivered
    const n = (await h.db.query("SELECT body, recipient FROM notifications WHERE trigger_status = 'intl_update'")).rows; assert.ok(n.some(x => /Held by customs/.test(x.body))); assert.ok(n.some(x => /: Delivered/.test(x.body) && /\+1/.test(x.recipient)));
    assert.equal(n.filter(x => /Departed origin/.test(x.body)).length, 2, 'sms + email to the sender, once');
    // admin list
    const l = (await h.api('/api/admin/international', { token: A })).body; assert.equal(l.shipments.length, 1); assert.equal(l.counts.done, 1); assert.equal((await h.api('/api/admin/international?stage=hold', { token: A })).body.shipments.length, 0);
    // domestic bookings still work and have no customs
    const dom = await post({ ...body({ service: 'dom_std', receiver: { ...b.receiver, country: 'KR', city: 'Seoul', postal: '06133', phone: '010-9876-5432' } }), requestId: 'dom-' + Math.random().toString(36).slice(2, 10), customs: undefined, sender: { ...b.sender, phone: '010-5555-1111' } });
    assert.equal(dom.status, 200, JSON.stringify(dom.body)); assert.equal(dom.body.international, false);
  } finally { await h.stop(); }
});
