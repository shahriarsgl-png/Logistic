'use strict';
const ExcelJS = require('exceljs');
const MAX_BYTES = 2 * 1024 * 1024, MAX_ROWS = 1000;
const ALIASES = {
  tracking: ['trackingnumber', 'tracking', 'trackingno', 'trackingid', 'awb', 'waybill', 'parcelid'], shop: ['shop', 'partnershop', 'partner', 'store', 'merchant'],
  orderRef: ['orderref', 'orderid', 'order', 'orderno', 'ref'], recipient: ['recipient', 'recipientname', 'customer', 'customername', 'name', 'consignee'],
  phone: ['phone', 'mobile', 'tel', 'phonenumber', 'recipientphone'], email: ['email', 'recipientemail', 'emailaddress'], address: ['address', 'deliveryaddress', 'shippingaddress'],
  description: ['description', 'parcel', 'item', 'contents', 'parceldescription'], weight: ['weight', 'weightkg', 'kg'], driver: ['driver', 'drivername', 'assignedto'],
  due: ['due', 'duetime', 'duehour', 'deliverytime', 'window', 'eta', 'deliveryby', 'timewindow'], date: ['date', 'deliverydate', 'scheduleddate'], priority: ['priority', 'service', 'servicelevel', 'speed']
};
const REQUIRED_COLS = [['tracking', 'tracking_number'], ['recipient', 'recipient'], ['address', 'address']];
const norm = h => String(h == null ? '' : h).toLowerCase().replace(/[^a-z0-9]/g, '');
const clean = (v, n = 200) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const fail = (m) => Object.assign(new Error(m), { status: 400 });

// CSV parser (quotes, escaped quotes, CRLF). Blank lines are kept so row numbers match the file.
function parseCSV(text) {
  text = String(text || '').replace(/^\uFEFF/, '');
  const first = text.split(/\r?\n/, 1)[0] || '', cnt = ch => first.split(ch).length - 1;
  const sep = cnt(';') > cnt(',') && cnt(';') >= cnt('\t') ? ';' : cnt('\t') > cnt(',') ? '\t' : ','; // Excel in some locales saves ; or tab
  const rows = []; let row = [], f = '', q = false;
  const push = () => { row.push(f); f = ''; rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true; else if (c === sep) { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; push(); } else f += c;
  }
  if (f !== '' || row.length) push();
  return rows;
}
function cellText(v) {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') { if (v.text != null) return String(v.text); if (v.result != null) return cellText(v.result); if (v.richText) return v.richText.map(r => r.text).join(''); return ''; }
  return String(v);
}
async function readTable({ filename, data, csv }, opts = {}) {
  const ALI = opts.aliases || ALIASES, REQ = opts.required || REQUIRED_COLS, MAXR = opts.maxRows || MAX_ROWS;
  const name = clean(filename || 'manifest.csv', 120), ext = (name.match(/\.([a-z0-9]+)$/i) || [])[1];
  let table;
  if (csv != null) {
    if (String(csv).length > MAX_BYTES) throw fail('File is too large (max 2 MB)');
    table = parseCSV(csv);
  } else {
    const buf = Buffer.from(String(data || ''), 'base64');
    if (!buf.length) throw fail('The file is empty');
    if (buf.length > MAX_BYTES) throw fail('File is too large (max 2 MB)');
    if (!['csv', 'xlsx'].includes((ext || '').toLowerCase())) throw fail('Only .csv and .xlsx files are accepted');
    if (ext.toLowerCase() === 'xlsx') {
      if (buf[0] !== 0x50 || buf[1] !== 0x4b) throw fail('This does not look like a real Excel (.xlsx) file');
      const wb = new ExcelJS.Workbook();
      try { await wb.xlsx.load(buf); } catch { throw fail('The Excel file could not be read. Save it again as .xlsx and retry'); }
      const ws = wb.worksheets[0]; if (!ws) throw fail('The Excel file has no sheets');
      table = []; const last = Math.min(ws.rowCount, MAXR + 1);
      for (let r = 1; r <= last; r++) { const row = ws.getRow(r), out = []; for (let c = 1; c <= Math.max(ws.columnCount, 12); c++) out.push(cellText(row.getCell(c).value)); table.push(out); }
    } else {
      if (buf.includes(0)) throw fail('This does not look like a text CSV file');
      table = parseCSV(buf.toString('utf8'));
    }
  }
  if (!table.length) throw fail('The file is empty');
  const headers = table[0].map(norm), col = {};
  for (const [k, names] of Object.entries(ALI)) col[k] = headers.findIndex(h => names.includes(h));
  const missing = REQ.filter(([k]) => col[k] < 0).map(([, label]) => label);
  if (missing.length) throw fail('Missing required column(s): ' + missing.join(', ') + '. Download the template to see the expected format');
  if (table.length - 1 > MAXR) throw fail(`Too many rows (max ${MAXR} per file)`);
  const rows = [];
  for (let i = 1; i < table.length; i++) {
    const line = table[i]; if (!line.some(x => String(x).trim() !== '')) continue;
    const o = { _row: i + 1 }; for (const k of Object.keys(col)) o[k] = col[k] >= 0 ? cellText(line[col[k]]).trim() : '';
    rows.push(o);
  }
  return { filename: name, rows };
}

const TRACK_RE = /^[A-Z0-9][A-Z0-9._/-]{3,39}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
function normDue(v) { const m = String(v || '').match(/(\d{1,2}):(\d{2})/g); if (!m) return ''; const [h, mi] = m[m.length - 1].split(':').map(Number); return h > 23 || mi > 59 ? null : String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0'); }
function validDate(s) { if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false; const d = new Date(s + 'T00:00:00Z'); return !isNaN(d) && d.toISOString().slice(0, 10) === s; }

// Turn raw rows into clean parcels plus understandable per-row messages.
function validateRows(rows, { defaultShop, defaultDate }) {
  const valid = [], rejected = [], seen = new Map();
  for (const r of rows) {
    const probs = [], tracking = clean(r.tracking, 60).toUpperCase().replace(/\s+/g, '');
    const shop = clean(r.shop || defaultShop, 80), recipient = clean(r.recipient, 100), address = clean(r.address, 250), phone = clean(r.phone, 30), email = clean(r.email, 120).toLowerCase();
    if (!tracking) probs.push('Tracking number is missing'); else if (!TRACK_RE.test(tracking)) probs.push(`Tracking number "${tracking.slice(0, 20)}" is not valid (use 4-40 letters, digits or - . _ /)`);
    if (!recipient) probs.push('Recipient name is missing');
    if (!address) probs.push('Delivery address is missing');
    if (!shop) probs.push('Shop name is missing (add a shop column or fill in the partner shop field)');
    if (!phone && !email) probs.push('Provide a phone number or an email so the customer can be notified');
    if (phone && phone.replace(/\D/g, '').length < 7) probs.push(`Phone number "${phone}" looks too short`);
    if (email && !EMAIL_RE.test(email)) probs.push(`Email "${email}" is not valid`);
    const pr = clean(r.priority, 20).toLowerCase(), priority = ['express', 'urgent', 'high', 'priority'].includes(pr) ? 'express' : 'standard';
    if (pr && !['standard', 'normal', 'regular', 'low', 'express', 'urgent', 'high', 'priority'].includes(pr)) probs.push(`Priority "${pr}" must be standard or express`);
    const date = clean(r.date) || defaultDate; if (!validDate(date)) probs.push(`Delivery date "${date}" must look like 2026-12-31`);
    const due = normDue(r.due); if (due === null) probs.push(`Delivery time "${r.due}" is not a valid time`);
    let weight = null; if (r.weight) { weight = Number(String(r.weight).replace(/[^\d.]/g, '')); if (!isFinite(weight) || weight <= 0 || weight > 999) probs.push(`Weight "${r.weight}" is not valid`); }
    if (tracking && seen.has(tracking)) { rejected.push({ row: r._row, tracking, type: 'duplicate', message: `Duplicate tracking number ${tracking} (already used in row ${seen.get(tracking)} of this file)` }); continue; }
    if (probs.length) { rejected.push({ row: r._row, tracking, type: 'invalid', message: probs.join('; ') }); continue; }
    seen.set(tracking, r._row);
    valid.push({ row: r._row, tracking, shop, orderRef: clean(r.orderRef, 60), recipient, phone, email, address, description: clean(r.description, 200), weight, driverName: clean(r.driver, 80), due: due || null, date, priority });
  }
  return { valid, rejected };
}
// Accepts JSON rows with any of the known header spellings (tracking_number, Tracking No, awb, ...).
function canonicalize(obj) {
  const o = {};
  for (const [key, val] of Object.entries(obj || {})) {
    const nk = norm(key), k = Object.keys(ALIASES).find(a => a.toLowerCase() === nk || ALIASES[a].includes(nk));
    if (k && o[k] == null) o[k] = cellText(val);
  }
  return o;
}
module.exports = { readTable, validateRows, canonicalize, MAX_BYTES };
