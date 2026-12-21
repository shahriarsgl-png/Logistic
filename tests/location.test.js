'use strict';
const test = require('node:test'), assert = require('node:assert');
const h = require('./helpers');
test('live driver location: opt-in, validated, shown to customers only while out for delivery', async () => {
  await h.start();
  try {
    const J = (p, o = {}) => h.api(p, o), A = await h.adminToken(), D1 = await h.driverToken(1), D2 = await h.driverToken(2);
    const p = await h.makeParcel(A); const id = p.parcel.id, t = p.parcel.token;
    assert.equal((await J(`/api/admin/parcels/${id}/assign`, { method: 'POST', token: A, body: { driverId: 1 } })).status, 200);
    assert.equal((await J('/api/driver/location', { method: 'POST', body: { lat: 35.1, lng: 129 } })).status, 401, 'login required');
    assert.equal((await J('/api/driver/location', { method: 'POST', token: D1, body: { lat: 'x', lng: 1 } })).status, 400);
    assert.equal((await J('/api/driver/location', { method: 'POST', token: D1, body: { lat: 91, lng: 1 } })).status, 400);
    assert.equal((await J('/api/driver/location', { method: 'POST', token: D1, body: { lat: 35.15321, lng: 129.11873, accuracy: 12.4 } })).status, 200);
    assert.ok(t, 'tracking token found');
    let tr = (await J('/api/track/' + t)).body; assert.equal(tr.live, null, 'hidden before out for delivery');
    const ev = (status, tk) => J('/api/driver/events', { method: 'POST', token: tk, body: { eventId: h.eid('l'), parcelId: id, kind: 'status', status } });
    assert.equal((await ev('picked_up', D1)).status, 200); assert.equal((await ev('out_for_delivery', D1)).status, 200);
    await new Promise(r => setTimeout(r, 5200)); // public tracking responses are cached for 5 seconds
    tr = (await J('/api/track/' + t)).body; assert.ok(tr.live, 'shown while out for delivery'); assert.equal(tr.live.lat, 35.15321); assert.equal(tr.live.lng, 129.11873);
    // another driver's location does not leak onto this parcel
    await J('/api/driver/location', { method: 'POST', token: D2, body: { lat: 37.5, lng: 127 } });
    await new Promise(r => setTimeout(r, 5200)); assert.equal((await J('/api/track/' + t)).body.live.lat, 35.15321);
    // driver stops sharing
    assert.equal((await J('/api/driver/location', { method: 'POST', token: D1, body: { stop: true } })).status, 200);
    await new Promise(r => setTimeout(r, 5200)); assert.equal((await J('/api/track/' + t)).body.live, null);
  } finally { await h.stop(); }
});
