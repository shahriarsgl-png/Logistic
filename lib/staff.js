'use strict';
// Staff accounts, role permissions, and the finance views (invoices and customers) for the admin site.
const db = require('./db');
const auth = require('./auth');

const ROLES = {
  admin: { label: 'Administrator', desc: 'Everything, including rates and staff accounts', perms: ['ops', 'reports', 'rates', 'invoices', 'customers', 'staff'] },
  dispatcher: { label: 'Dispatcher', desc: 'Parcels, pickups, drivers, international and notifications', perms: ['ops', 'reports'] },
  finance: { label: 'Finance', desc: 'Invoices, customers and reports. No dispatch or rate changes', perms: ['reports', 'invoices', 'customers'] },
};
const can = (role, perm) => perm === 'any' || !!(ROLES[role] && ROLES[role].perms.includes(perm));
const http = (s, m) => Object.assign(new Error(m), { status: s });
const USER_RE = /^[a-z0-9._-]{3,30}$/;
const pwOk = p => typeof p === 'string' && p.length >= 8 && p.length <= 100 && /[A-Za-z]/.test(p) && /\d/.test(p);
const view = r => ({ id: r.id, username: r.username, name: r.name, role: r.role, active: r.active, createdAt: new Date(r.created_at).getTime(), lastLogin: r.last_login ? new Date(r.last_login).getTime() : null });

// Returns { token-payload } or null. Never reveals whether the username exists.
async function login(username, password) {
  const u = String(username || '').trim().toLowerCase().slice(0, 40);
  const r = (await db.query('SELECT * FROM staff_users WHERE lower(username) = $1', [u])).rows[0];
  const ok = auth.checkPin(String(password || '').slice(0, 100), r ? r.password_hash : auth.hashPin('dummy-password-1'));
  if (!r || !ok || !r.active) return null;
  await db.query('UPDATE staff_users SET last_login = now() WHERE id = $1', [r.id]);
  return { r: 'admin', n: r.name, role: r.role, s: r.id };
}
// Role and active flag are read live, so a role change or a disabled account takes effect immediately.
async function current(id) { const r = (await db.query('SELECT role, active FROM staff_users WHERE id = $1', [id])).rows[0]; return r && r.active ? r.role : null; }

async function list() { return (await db.query('SELECT * FROM staff_users ORDER BY active DESC, lower(username)')).rows.map(view); }
async function create(b) {
  b = b || {}; const username = String(b.username || '').trim().toLowerCase(), name = String(b.name || '').trim().slice(0, 60), role = b.role;
  if (!USER_RE.test(username)) throw http(400, 'Username must be 3 to 30 letters, numbers, dots, dashes or underscores');
  if (!name) throw http(400, 'Enter the full name');
  if (!ROLES[role]) throw http(400, 'Choose a role');
  if (!pwOk(b.password)) throw http(400, 'Password must be at least 8 characters with a letter and a number');
  try { return view((await db.query('INSERT INTO staff_users(username, name, role, password_hash) VALUES ($1,$2,$3,$4) RETURNING *', [username, name, role, auth.hashPin(b.password)])).rows[0]); }
  catch (e) { if (e.code === '23505') throw http(409, 'That username is already taken'); throw e; }
}
async function update(id, b, selfId) {
  b = b || {}; const r = (await db.query('SELECT * FROM staff_users WHERE id = $1', [id])).rows[0]; if (!r) throw http(404, 'Staff account not found');
  const role = b.role === undefined ? r.role : b.role, active = b.active === undefined ? r.active : !!b.active;
  if (!ROLES[role]) throw http(400, 'Choose a role');
  if (id === selfId && (role !== r.role || !active)) throw http(400, 'You cannot change your own role or deactivate yourself');
  let hash = r.password_hash; if (b.password) { if (!pwOk(b.password)) throw http(400, 'Password must be at least 8 characters with a letter and a number'); hash = auth.hashPin(b.password); }
  const name = b.name === undefined ? r.name : String(b.name).trim().slice(0, 60); if (!name) throw http(400, 'Enter the full name');
  return view((await db.query('UPDATE staff_users SET role=$2, active=$3, password_hash=$4, name=$5 WHERE id=$1 RETURNING *', [id, role, active, hash, name])).rows[0]);
}

// ---- finance: invoices ----
const invRow = i => ({ id: i.id, number: i.number, status: i.status, total: Number(i.total), currency: i.currency, customer: i.customer_name || (i.bill_to && i.bill_to.name) || '-', email: i.customer_email || (i.bill_to && i.bill_to.email) || '', tracking: i.tracking_number || null, batch: i.batch_ref || null, issuedAt: new Date(i.issued_at).getTime(), dueDate: i.due_date ? String(i.due_date).slice(0, 10) : null, paidAt: i.paid_at ? new Date(i.paid_at).getTime() : null, paidBy: i.paid_by || null, method: i.pay_method || null });
async function invoices({ status, q } = {}) {
  const w = [], p = []; if (status === 'paid' || status === 'unpaid') { p.push(status); w.push(`i.status = $${p.length}`); }
  if (q) { p.push('%' + String(q).trim().toLowerCase().slice(0, 60) + '%'); w.push(`(lower(i.number) LIKE $${p.length} OR lower(c.name) LIKE $${p.length} OR lower(c.email) LIKE $${p.length} OR lower(pa.tracking_number) LIKE $${p.length})`); }
  const rows = (await db.query(`SELECT i.*, c.name AS customer_name, c.email AS customer_email, pa.tracking_number, b.ref AS batch_ref FROM invoices i LEFT JOIN customers c ON c.id = i.customer_id LEFT JOIN parcels pa ON pa.id = i.parcel_id LEFT JOIN bulk_batches b ON b.id = i.batch_id ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY i.id DESC LIMIT 300`, p)).rows.map(invRow);
  const t = (await db.query(`SELECT status, count(*)::int n, COALESCE(sum(total),0)::float s FROM invoices GROUP BY status`)).rows, g = s => t.find(x => x.status === s) || { n: 0, s: 0 };
  return { invoices: rows, totals: { unpaid: g('unpaid').n, unpaidAmount: Math.round(g('unpaid').s * 100) / 100, paid: g('paid').n, paidAmount: Math.round(g('paid').s * 100) / 100 } };
}
const METHODS = ['cash', 'card', 'transfer', 'other'];
async function setPaid(id, b, who) {
  b = b || {}; const paid = b.paid !== false, method = paid ? (METHODS.includes(b.method) ? b.method : 'other') : null;
  const r = await db.query('UPDATE invoices SET status=$2, paid_at=$3, paid_by=$4, pay_method=$5 WHERE id=$1 RETURNING *', [id, paid ? 'paid' : 'unpaid', paid ? new Date() : null, paid ? who : null, method]);
  if (!r.rows[0]) throw http(404, 'Invoice not found'); return invRow(r.rows[0]);
}
async function invoiceFull(id) {
  const i = (await db.query('SELECT * FROM invoices WHERE id = $1', [id])).rows[0]; if (!i) throw http(404, 'Invoice not found');
  return { id: i.id, number: i.number, status: i.status, currency: i.currency, total: Number(i.total), lines: i.lines, billTo: i.bill_to, issuedAt: new Date(i.issued_at).getTime(), dueDate: i.due_date ? String(i.due_date).slice(0, 10) : null, paidAt: i.paid_at ? new Date(i.paid_at).getTime() : null, seller: { name: 'SwiftRoute Logistic', note: 'Demo invoice for a university project. Not a legal tax invoice.' } };
}

// ---- finance: customers ----
async function customers({ q } = {}) {
  const p = [], w = q ? (p.push('%' + String(q).trim().toLowerCase().slice(0, 60) + '%'), 'WHERE lower(c.name) LIKE $1 OR lower(c.email) LIKE $1') : '';
  return (await db.query(`SELECT c.id, c.name, c.email, c.phone, c.created_at, c.last_login,
    (SELECT count(*)::int FROM parcels WHERE customer_id = c.id) AS shipments,
    (SELECT count(*)::int FROM invoices WHERE customer_id = c.id) AS invoices,
    (SELECT COALESCE(sum(total),0)::float FROM invoices WHERE customer_id = c.id) AS billed,
    (SELECT COALESCE(sum(total),0)::float FROM invoices WHERE customer_id = c.id AND status = 'unpaid') AS owed
    FROM customers c ${w} ORDER BY c.id DESC LIMIT 300`, p)).rows.map(r => ({ id: r.id, name: r.name, email: r.email, phone: r.phone || '', joinedAt: new Date(r.created_at).getTime(), lastLogin: r.last_login ? new Date(r.last_login).getTime() : null, shipments: r.shipments, invoices: r.invoices, billed: Math.round(r.billed * 100) / 100, owed: Math.round(r.owed * 100) / 100 }));
}
module.exports = { ROLES, can, login, current, list, create, update, invoices, setPaid, invoiceFull, customers };
