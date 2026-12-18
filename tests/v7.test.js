'use strict';
const test = require('node:test'), assert = require('node:assert');
const h = require('./helpers');
const { dateStr } = require('../lib/time');
test('v7: priority import, notification read/unread, public stats, failed retry keeps status safe', async () => {
  await h.start();
  try {
    const A = await h.adminToken(), D = await h.driverToken(1), today = dateStr();
    const rows = [
      { tracking_number: 'V7-EXP-1', shop: 'Shop A', recipient: 'Kim A', phone: '010-1111-2222', address: '1 Test St', date: today, priority: 'express' },
      { tracking_number: 'V7-STD-1', shop: 'Shop A', recipient: 'Lee B', phone: '010-3333-4444', address: '2 Test St', date: today },
      { tracking_number: 'V7-BAD-1', shop: 'Shop A', recipient: 'Park C', phone: '010-5555-6666', address: '3 Test St', date: today, priority: 'warp' }];
    const imp = (await h.api('/api/admin/manifest', { method: 'POST', token: A, body: { filename: 'v7.csv', rows } })).body;
    assert.equal(imp.imported, 2); assert.equal(imp.errors.length, 1, 'unknown priority rejected');
    const P = (await h.db.query("SELECT id, tracking_number, priority, status FROM parcels WHERE tracking_number LIKE 'V7-%' ORDER BY tracking_number")).rows;
    assert.deepEqual(P.map(x => x.priority), ['express', 'standard']);
    // re-import must not duplicate or reset anything
    const exp = P[0]; await h.api(`/api/admin/parcels/${exp.id}/assign`, { method: 'POST', token: A, body: { driverId: 1 } });
    const again = (await h.api('/api/admin/manifest', { method: 'POST', token: A, body: { filename: 'v7.csv', rows } })).body; assert.equal(again.imported, 0); assert.equal(again.duplicates.length, 2);
    assert.equal((await h.db.query('SELECT status FROM parcels WHERE id=$1', [exp.id])).rows[0].status, 'assigned', 'status preserved');
    // priority exposed to dispatcher and customer
    const board = (await h.api(`/api/admin/board?date=${today}&scope=all`, { token: A })).body; assert.equal(board.parcels.find(p => p.id === exp.id).priority, 'express'); assert.ok(board.unread > 0);
    const tok = (await h.db.query('SELECT token FROM parcels WHERE id=$1', [exp.id])).rows[0].token; assert.equal((await h.api('/api/track/' + tok)).body.priority, 'express');
    // read / unread
    const list = (await h.api(`/api/admin/notifications?date=all&scope=all`, { token: A })).body; assert.ok(list.length && list.every(n => n.read === false));
    const r1 = (await h.api('/api/admin/notifications/read', { method: 'POST', token: A, body: { ids: [list[0].id] } })).body; assert.equal(r1.updated, 1);
    const r2 = (await h.api('/api/admin/notifications/read', { method: 'POST', token: A, body: { ids: [list[0].id] } })).body; assert.equal(r2.updated, 0, 'idempotent');
    assert.equal((await h.api('/api/admin/notifications/read', { method: 'POST', body: { all: true } })).status, 401, 'needs login');
    const ra = (await h.api('/api/admin/notifications/read', { method: 'POST', token: A, body: { all: true } })).body; assert.ok(ra.updated >= 1);
    assert.equal((await h.api(`/api/admin/board?date=${today}&scope=all`, { token: A })).body.unread, 0);
    // failed delivery then retry through the failed-list endpoint
    await h.api('/api/driver/events', { method: 'POST', token: D, body: { eventId: h.eid('p'), parcelId: exp.id, status: 'picked_up' } });
    await h.api('/api/driver/events', { method: 'POST', token: D, body: { eventId: h.eid('o'), parcelId: exp.id, status: 'out_for_delivery' } });
    await h.api('/api/driver/events', { method: 'POST', token: D, body: { eventId: h.eid('f'), parcelId: exp.id, status: 'failed', reason: 'Customer unavailable', note: 'Nobody home' } });
    const rt = await h.api(`/api/admin/parcels/${exp.id}/retry`, { method: 'POST', token: A, body: { driverId: 1 } }); assert.equal(rt.status, 200);
    const after = (await h.db.query('SELECT status, attempt FROM parcels WHERE id=$1', [exp.id])).rows[0]; assert.equal(after.status, 'assigned'); assert.equal(after.attempt, 2);
    // public stats: counts only
    const st = (await h.api('/api/public-stats')).body; assert.deepEqual(Object.keys(st).sort(), ['delivered', 'shops', 'successRate', 'today', 'total']);
  } finally { await h.stop(); }
});
