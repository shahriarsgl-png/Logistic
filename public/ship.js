'use strict';
(async function () {
  const root = document.getElementById('wiz'); let META;
  const money = (v, cur) => { try { return new Intl.NumberFormat('en', { style: 'currency', currency: cur }).format(v); } catch { return cur + ' ' + Number(v).toFixed(2); } };
  const dlong = s => new Date(s + 'T00:00:00').toLocaleDateString('en', { weekday: 'long', month: 'short', day: 'numeric' });
  const post = async (url, body) => { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Something went wrong'); return j; };
  try { META = await (await fetch('/api/rates/meta')).json(); } catch { fill(root, h('p', { class: 'err' }, 'Could not load shipping data. Please refresh.')); return; }
  const typeSizes = { document: [35, 25, 2, 0.5], small: [25, 20, 15, 1], medium: [40, 30, 25, 4], large: [60, 40, 35, 10], custom: ['', '', '', ''] };
  const today = (() => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); })();
  const D = { requestId: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2)), step: 1, country: META.homeCountry,
    s: { name: '', phone: '', email: '', address: '', city: '', postal: '' }, r: { name: '', phone: '', email: '', address: '', city: '', postal: '' }, pkg: { type: 'small', weightKg: 1, length: 25, width: 20, height: 15 }, contents: '', declared: '', quote: null, service: null,
    pickup: { type: 'residential', date: '', slot: '', instructions: '', contactName: '', contactPhone: '' }, deliveryInstructions: '', slots: null, err: '', busy: false };
  const steps = ['Parcel', 'Details', 'Pickup', 'Review'];
  const bar = () => h('div', { class: 'stepper', role: 'list' }, steps.map((s, i) => h('span', { role: 'listitem', class: D.step === i + 1 ? 'on' : D.step > i + 1 ? 'done' : '', 'aria-current': D.step === i + 1 ? 'step' : null }, `${i + 1} ${s}`)));
  const fld = (label, key, obj, o = {}) => h('div', { class: o.cls || '' }, h('label', { class: 'lbl' }, label), h('input', { value: obj[key], maxlength: o.max || 120, inputmode: o.mode, autocomplete: o.ac || 'off', placeholder: o.ph || '', oninput: e => { obj[key] = e.target.value; } }));
  const errBox = () => h('p', { class: 'err', role: 'alert' }, D.err);
  const go = n => { D.step = n; D.err = ''; draw(); root.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const nav = (back, label, fn) => h('div', { class: 'wiz-nav' }, back ? h('button', { type: 'button', class: 'btn ghost', onclick: () => go(D.step - 1) }, 'Back') : h('span'), h('button', { type: 'button', class: 'btn lg', disabled: D.busy, onclick: fn }, D.busy ? 'Please wait…' : label));

  function step1() {
    const p = D.pkg, num = (l, k) => h('label', { class: 'mini' }, l, h('input', { inputmode: 'decimal', value: p[k], 'aria-label': l, oninput: e => { p[k] = e.target.value; D.quote = null; } }));
    const sel = h('select', { 'aria-label': 'Package type', onchange: e => { p.type = e.target.value; const s = typeSizes[p.type]; if (p.type !== 'custom') { p.length = s[0]; p.width = s[1]; p.height = s[2]; p.weightKg = s[3]; } D.quote = null; draw(); } }, META.packageTypes.map(([v, l]) => h('option', { value: v }, l))); sel.value = p.type;
    const q = D.quote;
    return [h('h2', { class: 'calc-h' }, h('span', { class: 'num' }, '1'), 'Route and parcel'), h('p', { class: 'route-type dom' }, 'Domestic booking (both addresses in the same country)'),
      h('div', { class: 'row3' }, h('div', {}, h('label', { class: 'lbl' }, 'Country'), (() => { const c = h('select', { 'aria-label': 'Country', onchange: e => { D.country = e.target.value; D.quote = null; } }, META.countries.map(x => h('option', { value: x.code }, x.name))); c.value = D.country; return c; })()), fld('Sender city', 'city', D.s, { ph: 'e.g. Busan' }), fld('Sender postal code', 'postal', D.s, { ph: 'e.g. 48058', max: 12 })),
      h('div', { class: 'row3' }, h('span'), fld('Receiver city', 'city', D.r, { ph: 'e.g. Seoul' }), fld('Receiver postal code', 'postal', D.r, { ph: 'e.g. 06133', max: 12 })),
      h('div', { class: 'pkg card-in' }, h('div', { class: 'pkg-h' }, h('b', {}, 'Parcel (one package)')), h('div', { class: 'pkg-g' }, h('label', { class: 'mini span2' }, 'Type', sel), num('Weight (kg)', 'weightKg'), num('Length (cm)', 'length'), num('Width (cm)', 'width'), num('Height (cm)', 'height'))),
      h('div', { class: 'row3' }, fld('Contents', 'contents', D, { ph: 'e.g. Books', max: 80, cls: 'span2' }), fld('Declared value (optional)', 'declared', D, { mode: 'decimal', max: 12 })),
      errBox(), q ? h('div', {}, h('h3', { class: 'mt2' }, 'Choose a service'), h('div', { class: 'res-grid' }, q.services.filter(s => s.pickupAvailable).map(s => h('label', { class: 'card res-card pickable ' + (D.service === s.code ? 'sel' : ''), }, h('input', { type: 'radio', name: 'svc', checked: D.service === s.code, onchange: () => { D.service = s.code; draw(); } }), h('div', { class: 'rc-top' }, h('span', { class: 'rc-tier' }, s.tier), h('h3', {}, s.name)), h('div', { class: 'rc-price' }, money(s.total, s.currency)), h('ul', { class: 'rc-facts' }, h('li', {}, icon('clock', 16), `${s.transit.min === s.transit.max ? s.transit.min : s.transit.min + '–' + s.transit.max} ${s.transit.unit}`), h('li', {}, icon('truck', 16), 'Estimated delivery ' + dlong(s.estimatedDelivery.from)))))),
        q.services.some(s => !s.pickupAvailable) ? h('p', { class: 'muted small' }, 'Services without doorstep pickup are not shown here.') : null, q.services.filter(s => s.pickupAvailable).length ? null : h('p', { class: 'err' }, 'No service with pickup is available for this parcel.'), h('p', { class: 'muted small' }, 'Shown price includes the pickup fee. The final price is confirmed by our system when you book.')) : null,
      h('div', { class: 'wiz-nav' }, h('span'), h('button', { type: 'button', class: 'btn lg', disabled: D.busy, onclick: q && D.service ? () => go(2) : getQuote }, D.busy ? 'Calculating…' : q ? (D.service ? 'Continue' : 'Choose a service to continue') : 'Get price'))];
  }
  async function getQuote() {
    D.err = ''; D.busy = true; draw();
    try { const p = D.pkg; D.quote = await post('/api/rates/quote', { origin: { country: D.country, city: D.s.city, postal: D.s.postal }, destination: { country: D.country, city: D.r.city, postal: D.r.postal }, shipDate: today, pickup: true, declaredValue: D.declared, contents: D.contents, packages: [{ type: p.type, qty: 1, weightKg: p.weightKg, length: p.length, width: p.width, height: p.height }] });
      if (!D.quote.domestic) { D.quote = null; throw new Error('International booking opens soon. Use the rate calculator to compare international prices.'); } if (!D.quote.services.some(s => s.code === D.service)) D.service = null; }
    catch (e) { D.err = e.message === 'Failed to fetch' ? 'No connection. Please try again.' : e.message; }
    D.busy = false; draw();
  }
  function step2() {
    return [h('h2', { class: 'calc-h' }, h('span', { class: 'num' }, '2'), 'Sender and receiver'), h('div', { class: 'route-grid' },
      h('fieldset', {}, h('legend', {}, 'Sender (pickup address)'), fld('Full name', 'name', D.s, { ac: 'name' }), fld('Phone', 'phone', D.s, { mode: 'tel', ac: 'tel', max: 30 }), fld('Email (optional)', 'email', D.s, { ac: 'email' }), fld('Street address', 'address', D.s, { ac: 'street-address', max: 200 }), h('p', { class: 'muted small mt' }, `${D.s.city}, ${D.s.postal}`)),
      h('fieldset', {}, h('legend', {}, 'Receiver'), fld('Full name', 'name', D.r), fld('Phone', 'phone', D.r, { mode: 'tel', max: 30 }), fld('Email (optional if phone given)', 'email', D.r), fld('Street address', 'address', D.r, { max: 200 }), h('p', { class: 'muted small mt' }, `${D.r.city}, ${D.r.postal}`))),
      fld('Delivery instructions (optional)', 'deliveryInstructions', D, { max: 300, ph: 'e.g. Leave with the concierge' }), errBox(),
      nav(true, 'Continue', () => { const bad = (x, l) => !x.name.trim() ? l + ': enter a name' : !x.address.trim() ? l + ': enter the street address' : null;
        D.err = bad(D.s, 'Sender') || bad(D.r, 'Receiver') || (D.s.phone.replace(/\D/g, '').length < 7 ? 'Sender: enter a valid phone number' : '') || (D.r.phone.replace(/\D/g, '').length < 7 && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(D.r.email) ? 'Receiver: enter a phone number or an email address' : '') || ''; D.err ? draw() : go(3); })];
  }
  async function loadSlots() { const d = D.pickup.date; D.slots = null; D.err = ''; draw(); try { const r = await fetch('/api/pickup/slots?date=' + encodeURIComponent(d)), j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Could not load time slots'); if (D.pickup.date === d) D.slots = j; } catch (e) { D.err = e.message; } draw(); }
  function step3() {
    const P = D.pickup, max = (() => { const d = new Date(today + 'T00:00:00'); d.setDate(d.getDate() + 60); return d.toISOString().slice(0, 10); })();
    const date = h('input', { type: 'date', min: today, max, value: P.date, 'aria-label': 'Pickup date', onchange: e => { P.date = e.target.value; P.slot = ''; if (P.date) loadSlots(); else { D.slots = null; draw(); } } });
    const types = h('div', { class: 'ptype', role: 'radiogroup', 'aria-label': 'Pickup location type' }, [['residential', 'Home'], ['office', 'Office'], ['business', 'Business']].map(([v, l]) => h('label', { class: P.type === v ? 'on' : '' }, h('input', { type: 'radio', name: 'lt', checked: P.type === v, onchange: () => { P.type = v; draw(); } }), l)));
    let slotsEl = null;
    if (P.date && !D.slots && !D.err) slotsEl = h('p', { class: 'muted' }, 'Loading time slots…');
    else if (D.slots) slotsEl = D.slots.slots.length ? h('div', { class: 'slots', role: 'radiogroup', 'aria-label': 'Pickup time slot' }, D.slots.slots.map(s => h('label', { class: 'slot ' + (P.slot === s.slot ? 'on ' : '') + (s.available ? '' : 'off') }, h('input', { type: 'radio', name: 'slot', disabled: !s.available, checked: P.slot === s.slot, onchange: () => { P.slot = s.slot; draw(); } }), h('b', {}, s.slot.replace('-', ' – ')), h('small', {}, s.available ? s.left + ' left' : s.reason)))) : h('p', { class: 'notice bad' }, D.slots.reason || 'No pickups on this day. Please choose another date.');
    return [h('h2', { class: 'calc-h' }, h('span', { class: 'num' }, '3'), 'Schedule the pickup'), h('p', { class: 'muted' }, 'A courier will collect the parcel from: ', h('b', {}, `${D.s.address}, ${D.s.city} ${D.s.postal}`)),
      h('label', { class: 'lbl' }, 'Pickup location type'), types, h('div', { class: 'row3' }, h('div', {}, h('label', { class: 'lbl' }, 'Pickup date'), date), fld('Contact person at pickup', 'contactName', P, { ph: D.s.name || 'Same as sender' }), fld('Contact phone', 'contactPhone', P, { mode: 'tel', ph: D.s.phone || 'Same as sender', max: 30 })),
      h('label', { class: 'lbl' }, 'Time slot'), slotsEl || h('p', { class: 'muted small' }, 'Choose a date to see the available time slots.'), fld('Pickup instructions (optional)', 'instructions', P, { max: 300, ph: 'e.g. Ring the bell, 3rd floor' }), errBox(),
      nav(true, 'Review booking', () => { D.err = !P.date ? 'Choose a pickup date' : !P.slot ? 'Choose a time slot' : ''; D.err ? draw() : go(4); })];
  }
  function step4() {
    const q = D.quote, s = q.services.find(x => x.code === D.service), P = D.pickup, row = (l, v) => [h('dt', {}, l), h('dd', {}, v)];
    return [h('h2', { class: 'calc-h' }, h('span', { class: 'num' }, '4'), 'Review and confirm'), h('div', { class: 'grid2' },
      h('div', { class: 'card' }, h('h3', { class: 't' }, 'Shipment'), h('dl', { class: 'info' }, row('Service', s.name), row('Parcel', `${D.contents || 'Parcel'} · ${D.pkg.weightKg} kg`), row('Sender', `${D.s.name}, ${D.s.phone}`), row('Pickup address', `${D.s.address}, ${D.s.city} ${D.s.postal}`), row('Receiver', `${D.r.name}${D.r.phone ? ', ' + D.r.phone : ''}`), row('Delivery address', `${D.r.address}, ${D.r.city} ${D.r.postal}`), row('Estimated delivery', dlong(s.estimatedDelivery.from)))),
      h('div', { class: 'card' }, h('h3', { class: 't' }, 'Pickup'), h('dl', { class: 'info' }, row('Date', dlong(P.date)), row('Time slot', P.slot.replace('-', ' – ')), row('Contact', `${P.contactName || D.s.name}, ${P.contactPhone || D.s.phone}`), row('Location', P.type)), h('h3', { class: 't mt2' }, 'Price'), h('table', { class: 'bd' }, s.breakdown.map(x => h('tr', {}, h('td', {}, x.label), h('td', {}, money(x.amount, s.currency)))), h('tr', { class: 'tot' }, h('td', {}, 'Total to pay'), h('td', {}, money(s.total, s.currency)))))),
      h('p', { class: 'muted small mt' }, 'The courier will not collect an unpaid or prohibited item. Payment is handled by SwiftRoute after pickup (no online payment in this demo). SMS and email confirmations are simulated in this demo.'), errBox(),
      nav(true, 'Confirm booking', confirm)];
  }
  async function confirm() {
    D.err = ''; D.busy = true; draw();
    const P = D.pickup, p = D.pkg;
    try { const r = await post('/api/bookings', { requestId: D.requestId, service: D.service, contents: D.contents, declaredValue: D.declared, deliveryInstructions: D.deliveryInstructions, sender: { ...D.s, country: D.country }, receiver: { ...D.r, country: D.country }, packages: [{ type: p.type, qty: 1, weightKg: p.weightKg, length: p.length, width: p.width, height: p.height }], pickup: { type: P.type, date: P.date, slot: P.slot, instructions: P.instructions, contactName: P.contactName, contactPhone: P.contactPhone } });
      D.done = r; D.step = 5; }
    catch (e) { D.err = e.message === 'Failed to fetch' ? 'No connection. Your booking was not confirmed. Please try again (you will not be charged twice).' : e.message; if (/slot/i.test(D.err)) { D.step = 3; loadSlots(); } }
    D.busy = false; draw();
  }
  function done() {
    const r = D.done, copy = async () => { try { await navigator.clipboard.writeText(r.trackingNumber); toast('Tracking number copied', 'ok'); } catch { toast('Select the number and copy it', 'err'); } };
    return h('div', { class: 'ship-done' }, h('div', { class: 'status-ic delivered' }, icon('check', 38)), h('h2', {}, 'Booking confirmed'), h('p', { class: 'muted' }, 'Your pickup is requested. We will confirm it shortly.'),
      h('div', { class: 'tn' }, 'Tracking number'), h('div', { class: 'tnum mono' }, r.trackingNumber), h('div', { class: 'row', style: 'justify-content:center;gap:10px;flex-wrap:wrap' }, h('button', { class: 'btn ghost', type: 'button', onclick: copy }, 'Copy number'), h('a', { class: 'btn', href: r.trackUrl }, icon('pin', 16), 'Track this shipment')),
      h('dl', { class: 'info mt2' }, h('dt', {}, 'Service'), h('dd', {}, r.service.name), h('dt', {}, 'Total'), h('dd', {}, money(r.price.total, r.price.currency)), h('dt', {}, 'Pickup'), h('dd', {}, `${dlong(r.pickup.date)}, ${r.pickup.slot.replace('-', ' – ')}`), h('dt', {}, 'Pickup reference'), h('dd', { class: 'mono' }, r.pickup.ref), h('dt', {}, 'Estimated delivery'), h('dd', {}, dlong(r.service.estimatedDelivery.from))),
      h('p', { class: 'muted small mt' }, 'Keep your tracking number. Your parcel moves to delivery after the courier collects it. To track later, use the number and the last 4 digits of the sender or receiver phone on the home page.'), h('a', { class: 'btn ghost mt', href: '/ship' }, 'Book another shipment'));
  }
  function draw() {
    const body = D.step === 5 ? done() : [bar(), ...[step1, step2, step3, step4][D.step - 1]()];
    fill(root, body);
  }
  draw();
})();
