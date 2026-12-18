'use strict';
const test = require('node:test'), assert = require('node:assert');
const h = require('./helpers');
const { dateStr } = require('../lib/time');
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const nextWorkday = () => { let d = addDays(dateStr(), 2); while (new Date(d + 'T00:00:00Z').getUTCDay() === 0) d = addDays(d, 1); return d; };
const sender = { name: 'Hana Kim', phone: '010-1234-5678', email: 'hana@example.com', address: '12 Haeundae-ro', city: 'Busan', postal: '48058', country: 'KR' };
const receiver = { name: 'Minho Park', phone: '010-9876-5432', email: 'minho@example.com', address: '5 Teheran-ro', city: 'Seoul', postal: '06133', country: 'KR' };
const body = (o = {}) => ({ requestId: 'req-' + Math.random().toString(36).slice(2, 12), service: 'dom_std', contents: 'Books', declaredValue: 40, sender, receiver, packages: [{ type: 'small', weightKg: 2, length: 25, width: 20, height: 15, qty: 1 }], pickup: { type: 'residential', date: nextWorkday(), slot: '09:00-12:00' }, ...o });
test('v15 phase C3: customer accounts, address book, history, invoices, guests unaffected', async () => {
  await h.start();
  try {
    const J = (path, o = {}) => h.api(path, o), reg = (o = {}) => J('/api/customer/register', { method: 'POST', body: { name: 'Hana Kim', email: 'Hana@Example.com', phone: '010-1234-5678', password: 'secret123', ...o } });
    // registration rules
    assert.equal((await reg({ password: 'short1' })).status, 400); assert.equal((await reg({ password: 'onlyletters' })).status, 400); assert.equal((await reg({ email: 'nope' })).status, 400); assert.equal((await reg({ name: '' })).status, 400);
    const r = await reg(); assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.customer.email, 'hana@example.com'); const T = r.body.token;
    assert.equal((await reg({ email: 'hana@example.com' })).status, 409, 'email is unique, case insensitive');
    assert.equal((await h.db.query('SELECT password_hash FROM customers')).rows[0].password_hash.includes('secret123'), false, 'password is hashed');
    // login
    assert.equal((await J('/api/customer/login', { method: 'POST', body: { email: 'hana@example.com', password: 'wrong' } })).status, 401); assert.equal((await J('/api/customer/login', { method: 'POST', body: { email: 'nobody@example.com', password: 'secret123' } })).status, 401);
    const li = await J('/api/customer/login', { method: 'POST', body: { email: 'HANA@example.com', password: 'secret123' } }); assert.equal(li.status, 200); const T2 = li.body.token;
    // protected routes, and a customer token is not an admin token
    assert.equal((await J('/api/customer/me')).status, 401); assert.equal((await J('/api/customer/me', { token: T2 })).body.name, 'Hana Kim'); assert.equal((await J('/api/admin/board', { token: T2 })).status, 401); assert.equal((await J('/api/customer/me', { token: await h.adminToken() })).status, 401);
    // profile + password
    assert.equal((await J('/api/customer/me', { method: 'PUT', token: T, body: { name: 'Hana K.', phone: '010-0000-1111' } })).body.name, 'Hana K.');
    assert.equal((await J('/api/customer/password', { method: 'POST', token: T, body: { current: 'bad', password: 'newsecret99' } })).status, 400); assert.equal((await J('/api/customer/password', { method: 'POST', token: T, body: { current: 'secret123', password: 'newsecret99' } })).status, 200);
    assert.equal((await J('/api/customer/login', { method: 'POST', body: { email: 'hana@example.com', password: 'secret123' } })).status, 401); assert.equal((await J('/api/customer/login', { method: 'POST', body: { email: 'hana@example.com', password: 'newsecret99' } })).status, 200);
    // address book: validation, default sender is unique, isolation between customers
    const A = (o = {}) => ({ label: 'Warehouse', ...sender, isDefaultSender: true, ...o });
    assert.equal((await J('/api/customer/addresses', { method: 'POST', token: T, body: A({ label: '' }) })).status, 400); assert.equal((await J('/api/customer/addresses', { method: 'POST', token: T, body: A({ email: 'x' }) })).status, 400);
    const a1 = (await J('/api/customer/addresses', { method: 'POST', token: T, body: A() })).body, a2 = (await J('/api/customer/addresses', { method: 'POST', token: T, body: A({ label: 'Home', isDefaultSender: true, city: 'Seoul' }) })).body;
    let list = (await J('/api/customer/addresses', { token: T })).body; assert.equal(list.length, 2); assert.equal(list.filter(x => x.isDefaultSender).length, 1); assert.equal(list[0].label, 'Home');
    const other = (await reg({ email: 'other@example.com', name: 'Other Person' })).body.token; assert.equal((await J('/api/customer/addresses', { token: other })).body.length, 0); assert.equal((await J('/api/customer/addresses/' + a1.id, { method: 'DELETE', token: other })).status, 404); assert.equal((await J('/api/customer/addresses/' + a1.id, { method: 'PUT', token: other, body: A() })).status, 404);
    assert.equal((await J('/api/customer/addresses/' + a1.id, { method: 'PUT', token: T, body: A({ label: 'Warehouse 2', isDefaultSender: false }) })).body.label, 'Warehouse 2'); assert.equal((await J('/api/customer/addresses/' + a2.id, { method: 'DELETE', token: T })).status, 200);
    // guest booking still works and creates no invoice
    const g = await J('/api/bookings', { method: 'POST', body: body() }); assert.equal(g.status, 200); assert.equal(g.body.invoice, null); assert.equal((await h.db.query('SELECT count(*)::int n FROM invoices')).rows[0].n, 0);
    // signed-in booking: linked to the account, invoice matches the price
    const b = await J('/api/bookings', { method: 'POST', token: T, body: body({ receiver: { ...receiver, phone: '010-7777-1111' }, sender: { ...sender, phone: '010-3333-4444' } }) }); assert.equal(b.status, 200, JSON.stringify(b.body)); assert.match(b.body.invoice.number, /^INV-\d{4}-\d{5}$/);
    const inv = (await J('/api/customer/invoices/' + b.body.invoice.id, { token: T })).body; assert.equal(inv.total, b.body.price.total); assert.equal(Math.round(inv.lines.reduce((a, l) => a + l.amount, 0) * 100) / 100, inv.total); assert.equal(inv.status, 'unpaid'); assert.equal(inv.billTo.name, 'Hana K.'); assert.ok(inv.seller.note);
    assert.equal((await J('/api/customer/invoices/' + b.body.invoice.id, { token: other })).status, 404, 'invoices are private'); assert.equal((await J('/api/customer/invoices/' + b.body.invoice.id)).status, 401);
    const sh = (await J('/api/customer/shipments', { token: T })).body; assert.equal(sh.length, 1); assert.equal(sh[0].trackingNumber, b.body.trackingNumber); assert.equal(sh[0].invoiceNumber, b.body.invoice.number); assert.match(sh[0].status, /Pickup requested/); assert.equal((await J('/api/customer/shipments', { token: other })).body.length, 0);
    // bulk booking: one invoice with a line per parcel plus one pickup fee
    const csv = 'recipient_name,recipient_phone,recipient_email,address,city,postal_code,weight_kg\nA One,010-5555-0001,a@example.com,1 Rd,Seoul,06133,2\nB Two,010-5555-0002,b@example.com,2 Rd,Daegu,41911,1.5';
    const pv = (await J('/api/bulk/preview', { method: 'POST', body: { csv, sender: { city: 'Busan', postal: '48058' }, pickupDate: nextWorkday() } })).body; assert.equal(pv.valid.length, 2);
    const bk = await J('/api/bulk/book', { method: 'POST', token: T, body: { requestId: 'bulk-' + Math.random().toString(36).slice(2, 10), sender: { ...sender, phone: '010-3333-4444' }, pickup: { type: 'business', date: nextWorkday(), slot: '12:00-15:00' }, rows: pv.valid } }); assert.equal(bk.status, 200, JSON.stringify(bk.body));
    const bi = (await J('/api/customer/invoices/' + bk.body.invoice.id, { token: T })).body; assert.equal(bi.lines.length, 3); assert.equal(bi.total, bk.body.total); assert.match(bi.lines[2].description, /pickup/i);
    assert.equal((await J('/api/customer/invoices', { token: T })).body.length, 2); assert.equal((await J('/api/customer/shipments', { token: T })).body.length, 3);
    // pages exist
    for (const pth of ['/account', '/invoice']) assert.equal((await fetch(h.baseUrl() + pth)).status, 200, pth);
  } finally { await h.stop(); }
});
