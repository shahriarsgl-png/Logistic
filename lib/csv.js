'use strict';
// Small RFC-4180 style CSV parser (quotes, escaped quotes, CRLF). Returns array of objects keyed by normalised header.
function parseCSV(text) {
  text = String(text || '').replace(/^\uFEFF/, '');
  const rows = []; let row = [], f = '', q = false;
  const pushRow = () => { row.push(f); f = ''; if (row.some(x => x.trim() !== '')) rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; pushRow(); }
    else f += c;
  }
  if (f !== '' || row.length) pushRow();
  if (!rows.length) return [];
  const head = rows[0].map(h => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  return rows.slice(1).map(r => { const o = {}; head.forEach((h, i) => { o[h] = (r[i] || '').trim(); }); return o; });
}
module.exports = { parseCSV };
