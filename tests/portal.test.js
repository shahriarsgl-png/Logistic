'use strict';
const test = require('node:test'), assert = require('node:assert');
const h = require('./helpers');
test('staff portal: drivers see only their own orders, admins see all, proofs are protected', async () => {
  await h.start();
  try {
    const J = (p, o = {}) => h.api(p, o), A = await h.adminToken(), D1 = await h.driverToken(1), D2 = await h.driverToken(2);
    assert.equal((await J('/api/portal/orders')).status, 401, 'no token');
    const p1 = await h.makeParcel(A), p2 = await h.makeParcel(A);
    for (const [p, d] of [[p1, 1], [p2, 2]]) assert.equal((await J(`/api/admin/parcels/${p.parcel.id}/assign`, { method: 'POST', token: A, body: { driverId: d } })).status, 200);
    let a = (await J('/api/portal/orders', { token: A })).body, d1 = (await J('/api/portal/orders', { token: D1 })).body;
    assert.equal(a.assigned.length, 2); assert.equal(a.role, 'admin');
    assert.equal(d1.assigned.length, 1); assert.equal(d1.assigned[0].trackingNumber, p1.tn); assert.equal(d1.role, 'driver');
    const ev = (parcelId, extra, tok) => J('/api/driver/events', { method: 'POST', token: tok, body: { eventId: h.eid('p'), parcelId, ...extra } });
    for (const st of ['picked_up', 'out_for_delivery']) assert.equal((await ev(p1.parcel.id, { kind: 'status', status: st }, D1)).status, 200);
    assert.equal((await ev(p1.parcel.id, { kind: 'status', status: 'delivered', note: 'Left at door', photo: h.jpeg() }, D1)).status, 200);
    a = (await J('/api/portal/orders', { token: A })).body; d1 = (await J('/api/portal/orders', { token: D1 })).body;
    const d2 = (await J('/api/portal/orders', { token: D2 })).body;
    assert.equal(a.delivered.length, 1); assert.equal(a.assigned.length, 1); assert.equal(a.totals.proofs, 1);
    assert.equal(d1.delivered.length, 1); assert.equal(d2.delivered.length, 0);
    const pid = d1.delivered[0].proofId; assert.ok(pid, 'proof id present');
    assert.equal((await J('/api/portal/proofs/' + pid, { raw: true })).status, 401);
    assert.equal((await J('/api/portal/proofs/' + pid, { token: D1, raw: true })).status, 200);
    assert.equal((await J('/api/portal/proofs/' + pid, { token: A, raw: true })).status, 200);
    assert.equal((await J('/api/portal/proofs/' + pid, { token: D2, raw: true })).status, 404, 'other driver cannot read it');
  } finally { await h.stop(); }
});
