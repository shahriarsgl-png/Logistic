'use strict';
// Customer accounts (email + password), address book, shipment history and invoices.
// Booking stays open to guests: an account only adds saved addresses, history and invoices.
const db = require('./db');
const auth = require('./auth');
const rates = require('./rates');
const svc = require('./service');
const intl = require('./international');
const { clean, http } = svc;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAX_ADDRESSES = 30;
const DUMMY = auth.hashPin('not-a-real-password');

const me = c => ({ id: c.id, name: c.name, email: c.email, phone: c.phone || '' });
const tokenFor = c => auth.sign({ r: 'customer', c: c.id, n: c.name }, 7 * 24 * 3600 * 1000);
function checkPassword(pw) { pw = String(pw == null ? '' : pw); if (pw.length < 8) throw http(400, 'Password must be at least 8 characters'); if (pw.length > 100) throw http(400, 'Password is too long'); if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) throw http(400, 'Password needs at least one letter and one number'); return pw; }

async function register(b) {
  b = b || {}; const name = clean(b.name, 100), email = clean(b.email, 120).toLowerCase(), phone = clean(b.phone, 30);
  if (name.length < 2) throw http(400, 'Enter your name'); if (!EMAIL_RE.test(email)) throw http(400, 'Enter a valid email address'); if (phone && phone.replace(/\D/g, '').length < 7) throw http(400, 'The phone number looks too short');
  const pw = checkPassword(b.password);
  if ((await db.query('SELECT 1 FROM customers WHERE lower(email) = $1', [email])).rowCount) throw http(409, 'An account with this email already exists. Please sign in.');
  let c; try { c = (await db.query('INSERT INTO customers(email, password_hash, name, phone, last_login) VALUES ($1,$2,$3,$4,now()) RETURNING *', [email, auth.hashPin(pw), name, phone || null])).rows[0]; }
  catch (e) { if (e.code === '23505') throw http(409, 'An account with this email already exists. Please sign in.'); throw e; }
  return { token: tokenFor(c), customer: me(c) };
}
async function login(b) {
  b = b || {}; const email = clean(b.email, 120).toLowerCase(), c = (await db.query('SELECT * FROM customers WHERE lower(email) = $1', [email])).rows[0];
  const ok = auth.checkPin(String(b.password || '').slice(0, 100), c ? c.password_hash : DUMMY);
  if (!c || !ok) throw Object.assign(http(401, 'Wrong email or password'), {});
  await db.query('UPDATE customers SET last_login = now() WHERE id = $1', [c.id]); return { token: tokenFor(c), customer: me(c) };
}
async function getMe(id) { const c = (await db.query('SELECT * FROM customers WHERE id = $1', [id])).rows[0]; if (!c) throw http(401, 'Please sign in again'); return me(c); }
async function updateMe(id, b) {
  b = b || {}; const name = clean(b.name, 100), phone = clean(b.phone, 30); if (name.length < 2) throw http(400, 'Enter your name'); if (phone && phone.replace(/\D/g, '').length < 7) throw http(400, 'The phone number looks too short');
  return me((await db.query('UPDATE customers SET name = $2, phone = $3 WHERE id = $1 RETURNING *', [id, name, phone || null])).rows[0]);
}
async function changePassword(id, b) {
  b = b || {}; const c = (await db.query('SELECT * FROM customers WHERE id = $1', [id])).rows[0]; if (!c) throw http(401, 'Please sign in again');
  if (!auth.checkPin(String(b.current || '').slice(0, 100), c.password_hash)) throw http(400, 'Your current password is not correct');
  const pw = checkPassword(b.password); await db.query('UPDATE customers SET password_hash = $2 WHERE id = $1', [id, auth.hashPin(pw)]); return { ok: true };
}

// ---------- address book ----------
const addrView = a => ({ id: a.id, label: a.label, name: a.name, phone: a.phone, email: a.email, address: a.address, city: a.city, postal: a.postal, country: a.country, isDefaultSender: a.is_default_sender });
function addrInput(b) {
  b = b || {}; const a = { label: clean(b.label, 40), name: clean(b.name, 100), phone: clean(b.phone, 30), email: clean(b.email, 120).toLowerCase(), address: clean(b.address, 200), city: clean(b.city, 60), postal: clean(b.postal, 12).toUpperCase(), country: clean(b.country, 2).toUpperCase() };
  if (!a.label) throw http(400, 'Give the address a short name, for example "Home" or "Warehouse"'); if (!a.name) throw http(400, 'Enter a name'); if (a.phone.replace(/\D/g, '').length < 7) throw http(400, 'Enter a valid phone number'); if (!EMAIL_RE.test(a.email)) throw http(400, 'Enter a valid email address');
  if (!a.address) throw http(400, 'Enter the street address'); if (!a.city) throw http(400, 'Enter the city'); if (!/^[A-Z0-9][A-Z0-9 -]{1,11}$/.test(a.postal)) throw http(400, 'Enter a valid postal code'); if (!/^[A-Z]{2}$/.test(a.country)) throw http(400, 'Choose the country'); a.isDefaultSender = b.isDefaultSender === true; return a;
}
async function listAddresses(id) { return (await db.query('SELECT * FROM customer_addresses WHERE customer_id = $1 ORDER BY is_default_sender DESC, label, id', [id])).rows.map(addrView); }
async function saveAddress(cid, aid, b) {
  const a = addrInput(b);
  return await db.tx(async c => {
    if (aid) { if (!(await c.query('SELECT 1 FROM customer_addresses WHERE id = $1 AND customer_id = $2', [aid, cid])).rowCount) throw http(404, 'Address not found'); }
    else if ((await c.query('SELECT count(*)::int n FROM customer_addresses WHERE customer_id = $1', [cid])).rows[0].n >= MAX_ADDRESSES) throw http(400, `You can save up to ${MAX_ADDRESSES} addresses`);
    if (a.isDefaultSender) await c.query('UPDATE customer_addresses SET is_default_sender = false WHERE customer_id = $1', [cid]);
    const r = aid ? await c.query('UPDATE customer_addresses SET label=$3, name=$4, phone=$5, email=$6, address=$7, city=$8, postal=$9, country=$10, is_default_sender=$11 WHERE id=$1 AND customer_id=$2 RETURNING *', [aid, cid, a.label, a.name, a.phone, a.email, a.address, a.city, a.postal, a.country, a.isDefaultSender])
      : await c.query('INSERT INTO customer_addresses(customer_id, label, name, phone, email, address, city, postal, country, is_default_sender) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *', [cid, a.label, a.name, a.phone, a.email, a.address, a.city, a.postal, a.country, a.isDefaultSender]);
    return addrView(r.rows[0]);
  });
}
async function deleteAddress(cid, aid) { const r = await db.query('DELETE FROM customer_addresses WHERE id = $1 AND customer_id = $2', [aid, cid]); if (!r.rowCount) throw http(404, 'Address not found'); return { ok: true }; }

// ---------- shipments and invoices ----------
async function shipments(cid) {
  const rows = (await db.query(`SELECT p.id, p.tracking_number, p.token, p.recipient_name, p.dest_city, p.dest_country, p.service_code, p.quote_total, p.quote_currency, p.shipment_type, p.intl_stage, p.status, p.created_at, p.sender_name,
      k.status AS pickup_status, k.pickup_date, b.ref AS batch_ref, i.number AS invoice_number, i.id AS invoice_id
    FROM parcels p LEFT JOIN pickups k ON k.id = p.pickup_id LEFT JOIN bulk_batches b ON b.id = p.batch_id LEFT JOIN invoices i ON (i.parcel_id = p.id OR (i.batch_id IS NOT NULL AND i.batch_id = p.batch_id))
    WHERE p.customer_id = $1 ORDER BY p.id DESC LIMIT 300`, [cid])).rows;
  const { LABEL } = require('./status'), PK = svc.PK_LABEL;
  return rows.map(p => {
    let label = LABEL[p.status];
    if (p.shipment_type === 'international' && p.intl_stage) label = intl.MILESTONES[p.intl_stage];
    else if (p.pickup_status && p.pickup_status !== 'picked_up' && p.status === 'imported') label = 'Pickup ' + PK[p.pickup_status].toLowerCase();
    else if (p.status === 'imported' && p.pickup_status === 'picked_up') label = p.shipment_type === 'international' ? 'Collected, awaiting export processing' : 'Collected, preparing for delivery';
    return { trackingNumber: p.tracking_number, token: p.token, recipient: p.recipient_name, to: `${p.dest_city}${p.dest_country ? ', ' + p.dest_country : ''}`, service: p.service_code, price: Number(p.quote_total), currency: p.quote_currency, international: p.shipment_type === 'international', status: label, delivered: p.status === 'delivered', batch: p.batch_ref || null, invoiceId: p.invoice_id || null, invoiceNumber: p.invoice_number || null, createdAt: new Date(p.created_at).getTime() };
  });
}
const invView = i => ({ id: i.id, number: i.number, status: i.status, currency: i.currency, total: Number(i.total), lines: i.lines, billTo: i.bill_to, issuedAt: new Date(i.issued_at).getTime(), dueDate: i.due_date ? String(i.due_date).slice(0, 10) : null, paidAt: i.paid_at ? new Date(i.paid_at).getTime() : null });
async function invoices(cid) { return (await db.query('SELECT * FROM invoices WHERE customer_id = $1 ORDER BY id DESC LIMIT 300', [cid])).rows.map(i => ({ ...invView(i), lines: undefined, lineCount: i.lines.length })); }
async function invoice(cid, id) {
  const i = (await db.query('SELECT * FROM invoices WHERE id = $1 AND customer_id = $2', [id, cid])).rows[0]; if (!i) throw http(404, 'Invoice not found');
  const S = await rates.getSettings(); return { ...invView(i), seller: { name: 'SwiftRoute Logistic', note: 'Demo invoice for a university project. Not a legal tax invoice.' }, currency: i.currency || S.currency };
}
// Called inside the booking transaction for a signed-in customer.
async function createInvoice(c, cid, { parcelId = null, batchId = null, currency, lines, dueDate, billTo }) {
  const total = Math.round(lines.reduce((a, l) => a + l.amount, 0) * 100) / 100, n = (await c.query("SELECT nextval('invoice_seq') AS n")).rows[0].n, d = new Date(), number = `INV-${String(d.getUTCFullYear()).slice(2)}${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(n).padStart(5, '0')}`;
  const r = await c.query('INSERT INTO invoices(number, customer_id, parcel_id, batch_id, currency, total, lines, bill_to, due_date) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, number, total', [number, cid, parcelId, batchId, currency, total, JSON.stringify(lines), JSON.stringify(billTo), dueDate || null]);
  return r.rows[0];
}
module.exports = { register, login, getMe, updateMe, changePassword, listAddresses, saveAddress, deleteAddress, shipments, invoices, invoice, createInvoice, tokenFor };
