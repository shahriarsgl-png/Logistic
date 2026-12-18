'use strict';
const test = require('node:test'), assert = require('node:assert');
const h = require('./helpers');
const { dateStr } = require('../lib/time');
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const nextWorkday = () => { let d = addDays(dateStr(), 2); while (new Date(d + 'T00:00:00Z').getUTCDay() === 0) d = addDays(d, 1); return d; };
const sender = { name: 'Hana Kim', phone: '010-1234-5678', email: 'hana@example.com', address: '12 Haeundae-ro', city: 'Busan', postal: '48058', country: 'KR' };
const receiver = { name: 'Minho Park', phone: '010-9876-5432', email: 'minho@example.com', address: '5 Teheran-ro', city: 'Seoul', postal: '06133', country: 'KR' };
test('v16 phase C4: staff roles, permissions, admin invoices and customers', async () => {
  await h.start();
  try {
    const J = (p, o = {}) => h.api(p, o), A = await h.adminToken();
    assert.equal((await J('/api/admin/me', { token: A })).body.role, 'admin');
    // create staff: validation + unique username
    const mk = (o = {}) => J('/api/admin/staff', { method: 'POST', token: A, body: { username: 'dana', name: 'Dana Lee', role: 'dispatcher', password: 'secret123', ...o } });
    assert.equal((await mk({ username: 'x' })).status, 400); assert.equal((await mk({ role: 'boss' })).status, 400); assert.equal((await mk({ password: 'short' })).status, 400);
    const d = await mk(); assert.equal(d.status, 200, JSON.stringify(d.body)); assert.equal((await mk({ username: 'DANA' })).status, 409);
    const f = (await mk({ username: 'finn', name: 'Finn Park', role: 'finance' })).body;
    assert.equal((await h.db.query('SELECT password_hash FROM staff_users')).rows.some(r => r.password_hash.includes('secret123')), false, 'hashed');
    const login = (u, p) => J('/api/auth/login', { method: 'POST', body: { role: 'admin', username: u, password: p } });
    assert.equal((await login('dana', 'wrong')).status, 401); assert.equal((await login('nobody', 'secret123')).status, 401);
    const D = (await login('dana', 'secret123')).body.token, F = (await login('finn', 'secret123')).body.token;
    // dispatcher: ops yes; money, rates, staff no
    assert.equal((await J('/api/admin/board', { token: D })).status, 200); assert.equal((await J('/api/admin/pickups', { token: D })).status, 200); assert.equal((await J('/api/admin/report', { token: D })).status, 200);
    for (const p of ['/api/admin/invoices', '/api/admin/customers', '/api/admin/staff', '/api/admin/rates/config']) assert.equal((await J(p, { token: D })).status, 403, p);
    // finance: invoices, customers, reports yes; dispatch, rates, staff no
    for (const p of ['/api/admin/invoices', '/api/admin/customers', '/api/admin/report']) assert.equal((await J(p, { token: F })).status, 200, p);
    for (const p of ['/api/admin/pickups', '/api/admin/international', '/api/admin/staff', '/api/admin/rates/config']) assert.equal((await J(p, { token: F })).status, 403, p);
    assert.equal((await J('/api/admin/bulk-assign', { method: 'POST', token: F, body: {} })).status, 403);
    assert.equal((await J('/api/admin/staff', { token: D })).status, 403); assert.equal((await J('/api/admin/staff')).status, 401);
    // admin invoice flow: customer books, finance marks paid, customer sees it
    const reg = (await J('/api/customer/register', { method: 'POST', body: { name: 'Hana Kim', email: 'hana@example.com', password: 'secret123' } })).body.token;
    const b = await J('/api/bookings', { method: 'POST', token: reg, body: { requestId: 'r-' + Math.random().toString(36).slice(2, 12), service: 'dom_std', contents: 'Books', declaredValue: 40, sender, receiver, packages: [{ type: 'small', weightKg: 2, length: 25, width: 20, height: 15, qty: 1 }], pickup: { type: 'residential', date: nextWorkday(), slot: '09:00-12:00' } } });
    assert.equal(b.status, 200, JSON.stringify(b.body)); const id = b.body.invoice.id;
    let l = (await J('/api/admin/invoices', { token: F })).body; assert.equal(l.invoices.length, 1); assert.equal(l.totals.unpaid, 1); assert.equal(l.invoices[0].customer, 'Hana Kim'); assert.ok(l.invoices[0].tracking);
    assert.equal((await J('/api/admin/invoices?q=hana', { token: F })).body.invoices.length, 1); assert.equal((await J('/api/admin/invoices?q=zzz', { token: F })).body.invoices.length, 0); assert.equal((await J('/api/admin/invoices/' + id, { token: F })).body.lines.length > 0, true);
    assert.equal((await J('/api/admin/invoices/' + id + '/paid', { method: 'POST', token: D, body: {} })).status, 403);
    const p = await J('/api/admin/invoices/' + id + '/paid', { method: 'POST', token: F, body: { method: 'card' } }); assert.equal(p.body.status, 'paid'); assert.equal(p.body.paidBy, 'Finn Park'); assert.equal(p.body.method, 'card');
    assert.equal((await J('/api/customer/invoices/' + id, { token: reg })).body.status, 'paid');
    assert.equal((await J('/api/admin/invoices?status=unpaid', { token: F })).body.invoices.length, 0);
    assert.equal((await J('/api/admin/invoices/' + id + '/paid', { method: 'POST', token: F, body: { paid: false } })).body.status, 'unpaid');
    assert.equal((await J('/api/admin/invoices/99999/paid', { method: 'POST', token: F, body: {} })).status, 404);
    const cs = (await J('/api/admin/customers', { token: F })).body.customers; assert.equal(cs.length, 1); assert.equal(cs[0].shipments, 1); assert.equal(cs[0].invoices, 1); assert.ok(cs[0].owed > 0); assert.equal(Object.keys(cs[0]).includes('password_hash'), false);
    // manage: change role, reset password, disable -> existing token stops working; cannot lock yourself out
    assert.equal((await J('/api/admin/staff/' + f.id, { method: 'PUT', token: A, body: { role: 'dispatcher' } })).body.role, 'dispatcher'); assert.equal((await J('/api/admin/invoices', { token: F })).status, 403, 'role change applies immediately'); assert.equal((await J('/api/admin/pickups', { token: F })).status, 200);
    const dana = d.body.id; assert.equal((await J('/api/admin/staff/' + dana, { method: 'PUT', token: A, body: { password: 'brandnew77' } })).status, 200); assert.equal((await login('dana', 'secret123')).status, 401); assert.equal((await login('dana', 'brandnew77')).status, 200);
    assert.equal((await J('/api/admin/staff/' + dana, { method: 'PUT', token: A, body: { active: false } })).body.active, false); assert.equal((await J('/api/admin/board', { token: D })).status, 401, 'disabled staff are signed out'); assert.equal((await login('dana', 'brandnew77')).status, 401);
    assert.equal((await J('/api/admin/staff/' + dana, { method: 'PUT', token: A, body: { role: 'nope' } })).status, 400); assert.equal((await J('/api/admin/staff/9999', { method: 'PUT', token: A, body: {} })).status, 404);
    const D2 = (await (async () => { await J('/api/admin/staff/' + dana, { method: 'PUT', token: A, body: { active: true } }); return login('dana', 'brandnew77'); })()).body.token;
    assert.equal((await J('/api/admin/staff/' + dana, { method: 'PUT', token: D2, body: { role: 'admin' } })).status, 403, 'dispatcher cannot promote themselves');
    // pages
    assert.equal((await J('/admin')).status, 200);
  } finally { await h.stop(); }
});
