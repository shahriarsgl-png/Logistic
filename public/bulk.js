'use strict';
(async function () {
  const root = document.getElementById('wiz'); let META;
  const money = (v, cur) => { try { return new Intl.NumberFormat('en', { style: 'currency', currency: cur }).format(v); } catch { return cur + ' ' + Number(v).toFixed(2); } };
  const dlong = s => new Date(s + 'T00:00:00').toLocaleDateString('en', { weekday: 'long', month: 'short', day: 'numeric' });
  const post = async (url, body) => { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(custSignedIn() ? { Authorization: 'Bearer ' + localStorage.getItem(CUST_KEY) } : {}) }, body: JSON.stringify(body) }), j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Something went wrong'); return j; };
  try { META = await (await fetch('/api/rates/meta')).json(); } catch { fill(root, h('p', { class: 'err' }, 'Could not load shipping data. Please refresh.')); return; }
  let ME = null, ADDR = []; if (custSignedIn()) { try { [ME, ADDR] = await Promise.all([custApi('/api/customer/me'), custApi('/api/customer/addresses')]); } catch { ME = null; ADDR = []; } }
  const today = (() => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); })();
  const D = { requestId: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2), step: 1, s: { name: '', phone: '', email: '', address: '', city: '', postal: '' }, pickup: { type: 'business', date: '', slot: '', instructions: '', contactName: '', contactPhone: '' },
    slots: null, file: null, picked: false, prev: null, skip: false, err: '', busy: false, done: null };
  const steps = ['Pickup', 'Upload', 'Review and book'];
  const EM = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const bar = () => h('div', { class: 'stepper', role: 'list' }, steps.map((s, i) => h('span', { role: 'listitem', class: D.step === i + 1 ? 'on' : D.step > i + 1 ? 'done' : '', 'aria-current': D.step === i + 1 ? 'step' : null }, `${i + 1} ${s}`)));
  const fld = (label, key, obj, o = {}) => h('div', { class: o.cls || '' }, h('label', { class: 'lbl' }, label, o.req ? h('span', { class: 'req', 'aria-hidden': 'true' }, ' *') : null), h('input', { value: obj[key], required: !!o.req, maxlength: o.max || 120, inputmode: o.mode, autocomplete: o.ac || 'off', placeholder: o.ph || '', oninput: e => { obj[key] = e.target.value; if (o.reset) { D.prev = null; } } }));
  const errBox = () => h('p', { class: 'err', role: 'alert' }, D.err);
  const go = n => { D.step = n; D.err = ''; draw(); root.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const nav = (back, label, fn, dis) => h('div', { class: 'wiz-nav' }, back ? h('button', { type: 'button', class: 'btn ghost', onclick: () => go(D.step - 1) }, 'Back') : h('span'), h('button', { type: 'button', class: 'btn lg', disabled: D.busy || dis, onclick: fn }, D.busy ? 'Please wait…' : label));
  const csvCell = v => { v = String(v == null ? '' : v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const download = (name, rows) => { const a = h('a', { href: URL.createObjectURL(new Blob(['\uFEFF' + rows.map(r => r.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv' })), download: name }); document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); };
  async function loadSlots() { const d = D.pickup.date; D.slots = null; D.err = ''; draw(); try { const r = await fetch('/api/pickup/slots?date=' + encodeURIComponent(d)), j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Could not load time slots'); if (D.pickup.date === d) D.slots = j; } catch (e) { D.err = e.message; } draw(); }

  function step1() {
    const P = D.pickup, max = (() => { const d = new Date(today + 'T00:00:00'); d.setDate(d.getDate() + 60); return d.toISOString().slice(0, 10); })();
    const date = h('input', { type: 'date', min: today, max, value: P.date, 'aria-label': 'Pickup date', onchange: e => { P.date = e.target.value; P.slot = ''; D.prev = null; if (P.date) loadSlots(); else { D.slots = null; draw(); } } });
    const types = h('div', { class: 'ptype', role: 'radiogroup', 'aria-label': 'Pickup location type' }, [['business', 'Business'], ['office', 'Office'], ['residential', 'Home']].map(([v, l]) => h('label', { class: P.type === v ? 'on' : '' }, h('input', { type: 'radio', name: 'lt', checked: P.type === v, onchange: () => { P.type = v; draw(); } }), l)));
    let slotsEl = null;
    if (P.date && !D.slots && !D.err) slotsEl = h('p', { class: 'muted' }, 'Loading time slots…');
    else if (D.slots) slotsEl = D.slots.slots.length ? h('div', { class: 'slots', role: 'radiogroup', 'aria-label': 'Pickup time slot' }, D.slots.slots.map(s => h('label', { class: 'slot ' + (P.slot === s.slot ? 'on ' : '') + (s.available ? '' : 'off') }, h('input', { type: 'radio', name: 'slot', disabled: !s.available, checked: P.slot === s.slot, onchange: () => { P.slot = s.slot; draw(); } }), h('b', {}, s.slot.replace('-', ' – ')), h('small', {}, s.available ? s.left + ' left' : s.reason)))) : h('p', { class: 'notice bad' }, D.slots.reason || 'No pickups on this day. Please choose another date.');
    const home = ADDR.filter(a => a.country === META.homeCountry); if (ME && !D.picked) { D.picked = true; const d = home.find(a => a.isDefaultSender); if (d) Object.assign(D.s, { name: d.name, phone: d.phone, email: d.email, address: d.address, city: d.city, postal: d.postal }); else if (!D.s.name) Object.assign(D.s, { name: ME.name, phone: ME.phone || '', email: ME.email }); }
    const pick = ME && home.length ? h('label', { class: 'mini' }, 'Use a saved address', h('select', { 'aria-label': 'Saved address', onchange: e => { const a = home.find(x => x.id === Number(e.target.value)); if (a) { Object.assign(D.s, { name: a.name, phone: a.phone, email: a.email, address: a.address, city: a.city, postal: a.postal }); D.prev = null; draw(); } } }, h('option', { value: '' }, 'Choose a saved address'), home.map(a => h('option', { value: a.id }, `${a.label}: ${a.city}`)))) : null;
    return [h('h2', { class: 'calc-h' }, h('span', { class: 'num' }, '1'), 'Where and when should we collect the parcels?'), ME ? h('p', { class: 'notice ok' }, icon('check', 18), h('div', {}, 'Signed in as ' + ME.name, h('small', {}, 'This booking gets one invoice in your account.'))) : h('p', { class: 'muted small' }, 'Have an account? ', h('a', { href: '/account' }, 'Sign in'), ' to use saved addresses and get an invoice. You can also book as a guest.'), pick, h('p', { class: 'muted small' }, h('span', { class: 'req' }, '*'), ' Required. We collect every parcel from this one address in ', (META.countries.find(c => c.code === META.homeCountry) || {}).name || META.homeCountry, '.'),
      h('fieldset', {}, h('legend', {}, 'Sender and pickup address'), h('div', { class: 'row3' }, fld('Name or company', 'name', D.s, { ac: 'organization', req: 1, reset: 1 }), fld('Phone', 'phone', D.s, { mode: 'tel', ac: 'tel', max: 30, req: 1 }), fld('Email', 'email', D.s, { mode: 'email', ac: 'email', req: 1 })),
        fld('Street address', 'address', D.s, { ac: 'street-address', max: 200, req: 1 }), h('div', { class: 'row3' }, fld('City', 'city', D.s, { req: 1, reset: 1 }), fld('Postal code', 'postal', D.s, { max: 12, req: 1, reset: 1 }), h('span'))),
      h('label', { class: 'lbl mt' }, 'Pickup location type'), types, h('div', { class: 'row3' }, h('div', {}, h('label', { class: 'lbl' }, 'Pickup date', h('span', { class: 'req' }, ' *')), date), fld('Contact person at pickup', 'contactName', P, { ph: D.s.name || 'Same as sender' }), fld('Contact phone', 'contactPhone', P, { mode: 'tel', ph: D.s.phone || 'Same as sender', max: 30 })),
      h('label', { class: 'lbl' }, 'Time slot', h('span', { class: 'req' }, ' *')), slotsEl || h('p', { class: 'muted small' }, 'Choose a date to see the available time slots.'), fld('Pickup instructions (optional)', 'instructions', P, { max: 300, ph: 'e.g. Loading bay at the back' }), errBox(),
      nav(false, 'Continue', () => { const s = D.s; D.err = !s.name.trim() ? 'Enter the sender name' : s.phone.replace(/\D/g, '').length < 7 ? 'Enter a valid sender phone number' : !EM.test(s.email.trim()) ? 'Enter a valid sender email address' : !s.address.trim() ? 'Enter the street address' : !s.city.trim() ? 'Enter the city' : !s.postal.trim() ? 'Enter the postal code' : !P.date ? 'Choose a pickup date' : !P.slot ? 'Choose a time slot' : ''; D.err ? draw() : go(2); })];
  }
  const fileInfo = () => D.file ? h('p', { class: 'muted small mt' }, icon('check', 14), ` ${D.file.name} (${Math.max(1, Math.round(D.file.size / 1024))} KB)`) : null;
  async function toB64(file) { const b = new Uint8Array(await file.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); }
  async function check() {
    if (!D.file) { D.err = 'Choose a CSV or Excel file first'; return draw(); }
    D.err = ''; D.busy = true; draw();
    try { const P = D.pickup; D.prev = await post('/api/bulk/preview', { filename: D.file.name, data: await toB64(D.file), sender: { city: D.s.city, postal: D.s.postal }, pickupDate: P.date }); D.skip = false; }
    catch (e) { D.prev = null; D.err = e.message === 'Failed to fetch' ? 'No connection. Please try again.' : e.message; }
    D.busy = false; draw();
  }
  function step2() {
    const pick = h('input', { type: 'file', accept: '.csv,.xlsx', id: 'bf', 'aria-label': 'Parcel file', onchange: e => { D.file = e.target.files[0] || null; D.prev = null; D.err = ''; draw(); } });
    return [h('h2', { class: 'calc-h' }, h('span', { class: 'num' }, '2'), 'Upload your parcel file'),
      h('div', { class: 'notice' }, icon('list', 18), h('div', {}, 'Start from our template', h('small', {}, 'Required columns: recipient_name, recipient_phone, recipient_email, address, city, postal_code, weight_kg. Optional: contents, declared_value, service, reference, delivery_instructions and the parcel size.'), h('small', {}, h('a', { href: '/sample/bulk-template.xlsx', download: '' }, 'Excel template'), ' · ', h('a', { href: '/sample/bulk-template.csv', download: '' }, 'CSV template'), ' · ', h('a', { href: '/sample/bulk-with-errors.csv', download: '' }, 'Example with mistakes')))),
      h('div', { class: 'drop mt' }, h('label', { class: 'lbl', for: 'bf' }, 'CSV or Excel file (up to 200 parcels, 2 MB)'), pick, fileInfo()), errBox(),
      D.prev ? [h('p', { class: 'notice ok' }, icon('check', 18), h('div', {}, `File checked: ${D.prev.valid.length} of ${D.prev.total} rows are ready to book.`, D.prev.rejected.length ? h('small', {}, `${D.prev.rejected.length} row${D.prev.rejected.length > 1 ? 's need' : ' needs'} attention on the next step.`) : null))] : null,
      nav(true, D.prev ? 'Continue' : 'Check file', D.prev ? () => go(3) : check, !D.file && !D.prev)];
  }
  function step3() {
    const p = D.prev, S = p.summary, rej = p.rejected, P = D.pickup;
    const tbl = h('div', { class: 'tablewrap' }, h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, ['Row', 'Recipient', 'To', 'Weight', 'Service', 'Delivery by', 'Price'].map(x => h('th', {}, x)))),
      h('tbody', {}, p.valid.map(v => h('tr', {}, h('td', {}, v.row), h('td', {}, v.recipient, v.reference ? h('span', { class: 'meta' }, v.reference) : null), h('td', {}, v.city, h('span', { class: 'meta' }, v.postal + (v.remote ? ' · remote area' : ''))), h('td', {}, v.weightKg + ' kg'), h('td', {}, v.service), h('td', {}, dlong(v.eta.from)), h('td', {}, money(v.price, v.currency)))))));
    const bad = rej.length ? h('div', { class: 'mt2' }, h('div', { class: 'notice bad' }, icon('alert', 18), h('div', {}, `${rej.length} row${rej.length > 1 ? 's have' : ' has'} problems`, h('small', {}, 'Fix them in your file and upload it again, or book only the valid rows.'))),
      h('div', { class: 'tablewrap mt' }, h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, h('th', {}, 'Row'), h('th', {}, 'Problem'))), h('tbody', {}, rej.map(r => h('tr', {}, h('td', {}, r.row), h('td', {}, r.message)))))),
      h('div', { class: 'row wrap mt' }, h('button', { type: 'button', class: 'btn ghost sm', onclick: () => download('bulk-errors.csv', [['row', 'problem'], ...rej.map(r => [r.row, r.message])]) }, 'Download error report'), h('button', { type: 'button', class: 'btn ghost sm', onclick: () => { D.prev = null; D.file = null; go(2); } }, 'Upload a fixed file')),
      h('label', { class: 'check mt' }, h('input', { type: 'checkbox', checked: D.skip, onchange: e => { D.skip = e.target.checked; draw(); } }), ` Book only the ${p.valid.length} valid row${p.valid.length === 1 ? '' : 's'} and skip the rows with problems.`)) : null;
    const can = p.valid.length && (!rej.length || D.skip);
    return [h('h2', { class: 'calc-h' }, h('span', { class: 'num' }, '3'), 'Review and book'),
      h('div', { class: 'grid2' }, h('div', { class: 'card' }, h('h3', { class: 't' }, 'Pickup'), h('dl', { class: 'info' }, h('dt', {}, 'From'), h('dd', {}, `${D.s.name}, ${D.s.address}, ${D.s.city} ${D.s.postal}`), h('dt', {}, 'When'), h('dd', {}, `${dlong(P.date)}, ${P.slot.replace('-', ' – ')}`), h('dt', {}, 'Contact'), h('dd', {}, `${P.contactName || D.s.name}, ${P.contactPhone || D.s.phone}`))),
        h('div', { class: 'card' }, h('h3', { class: 't' }, 'Price'), h('table', { class: 'bd' }, h('tr', {}, h('td', {}, `${S.count} parcel${S.count === 1 ? '' : 's'}`), h('td', {}, money(S.parcelsTotal, S.currency))), h('tr', {}, h('td', {}, 'Doorstep pickup (once for the whole batch)'), h('td', {}, money(S.pickupFee, S.currency))), h('tr', { class: 'tot' }, h('td', {}, 'Total to pay'), h('td', {}, money(S.total, S.currency)))))),
      h('h3', { class: 'mt2' }, `Parcels ready to book (${p.valid.length})`), p.valid.length ? tbl : h('p', { class: 'notice bad' }, 'No valid rows. Upload a fixed file.'), bad,
      h('p', { class: 'muted small mt' }, 'Prices are calculated again by our server when you confirm. Payment is handled by SwiftRoute after pickup (no online payment in this demo). SMS and email confirmations are simulated in this demo.'), errBox(), nav(true, `Book ${p.valid.length} parcel${p.valid.length === 1 ? '' : 's'}`, confirm, !can)];
  }
  async function confirm() {
    D.err = ''; D.busy = true; draw(); const P = D.pickup;
    try { D.done = await post('/api/bulk/book', { requestId: D.requestId, filename: D.file && D.file.name, sender: { ...D.s }, pickup: { ...P }, rows: D.prev.valid, skipInvalid: D.skip }); D.step = 4; }
    catch (e) { D.err = e.message === 'Failed to fetch' ? 'No connection. Your booking was not confirmed. Please try again (you will not be booked twice).' : e.message; if (/slot/i.test(D.err)) { D.step = 1; loadSlots(); } }
    D.busy = false; draw();
  }
  function done() {
    const r = D.done, P = r.pickup;
    return h('div', { class: 'ship-done' }, h('div', { class: 'status-ic delivered' }, icon('check', 38)), h('h2', {}, `${r.count} parcel${r.count === 1 ? '' : 's'} booked`), h('p', { class: 'muted' }, 'Your pickup is requested. We will confirm it shortly.'), h('div', { class: 'tn' }, 'Booking reference'), h('div', { class: 'tnum mono' }, r.ref), r.invoice ? h('p', { class: 'notice ok mt' }, icon('check', 18), h('div', {}, 'Invoice ' + r.invoice.number + ' is ready', h('small', {}, h('a', { href: '/invoice?id=' + r.invoice.id }, 'View or print the invoice')))) : h('p', { class: 'muted small mt' }, 'Create a free ', h('a', { href: '/account' }, 'account'), ' to get invoices for your bookings.'),
      h('dl', { class: 'info mt2' }, h('dt', {}, 'Pickup'), h('dd', {}, `${dlong(P.date)}, ${P.slot.replace('-', ' – ')}`), h('dt', {}, 'Pickup reference'), h('dd', { class: 'mono' }, P.ref), h('dt', {}, 'Total'), h('dd', {}, money(r.total, r.currency)), r.skipped ? [h('dt', {}, 'Skipped rows'), h('dd', {}, String(r.skipped))] : null),
      h('div', { class: 'row', style: 'justify-content:center;gap:10px;flex-wrap:wrap;margin-top:14px' }, h('button', { type: 'button', class: 'btn', onclick: () => download(`tracking-${r.ref}.csv`, [['tracking_number', 'reference', 'recipient', 'city', 'service', 'price', 'tracking_link'], ...r.parcels.map(x => [x.trackingNumber, x.reference || '', x.recipient, x.city, x.service, x.price, x.trackUrl])]) }, icon('list', 16), 'Download tracking list (CSV)'), h('a', { class: 'btn ghost', href: '/bulk' }, 'Book another file')),
      h('div', { class: 'tablewrap mt2', style: 'text-align:left' }, h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, ['Tracking number', 'Recipient', 'To', 'Price'].map(x => h('th', {}, x)))), h('tbody', {}, r.parcels.map(x => h('tr', {}, h('td', {}, h('a', { class: 'mono', href: x.trackUrl }, x.trackingNumber)), h('td', {}, x.recipient), h('td', {}, x.city), h('td', {}, money(x.price, r.currency))))))),
      h('p', { class: 'muted small mt' }, 'Keep the tracking list. Each parcel has its own tracking page. Parcels move to delivery after the courier collects them.'));
  }
  function draw() { fill(root, D.step === 4 ? done() : [bar(), [step1, step2, step3][D.step - 1]()]); }
  draw();
})();
