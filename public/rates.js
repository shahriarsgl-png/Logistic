'use strict';
(async function () {
  const $id = id => document.getElementById(id); let META = null, LAST = null;
  const money = (v, cur) => { try { return new Intl.NumberFormat('en', { style: 'currency', currency: cur }).format(v); } catch { return cur + ' ' + v.toFixed(2); } };
  const dstr = s => new Date(s + 'T00:00:00').toLocaleDateString('en', { weekday: 'short', month: 'short', day: 'numeric' });
  try { META = await (await fetch('/api/rates/meta')).json(); } catch { $id('rerr').textContent = 'Could not load shipping data. Please refresh.'; return; }
  for (const id of ['oc', 'dc']) fill($id(id), META.countries.map(c => h('option', { value: c.code }, c.name)));
  $id('oc').value = META.homeCountry; $id('dc').value = META.homeCountry; $id('div').textContent = META.divisor;
  const today = new Date(); today.setMinutes(today.getMinutes() - today.getTimezoneOffset()); $id('sdate').value = today.toISOString().slice(0, 10); $id('sdate').min = $id('sdate').value;
  const typeSizes = { document: [35, 25, 2, 0.5], small: [25, 20, 15, 1], medium: [40, 30, 25, 4], large: [60, 40, 35, 10], custom: ['', '', '', ''] };
  const pk = []; let seq = 0;
  function pkgRow() {
    const id = ++seq, o = { id }, set = (k, el) => { o[k] = el; return el; };
    const type = set('type', h('select', { 'aria-label': 'Package type', onchange: e => { const s = typeSizes[e.target.value]; if (e.target.value !== 'custom') { o.l.value = s[0]; o.w.value = s[1]; o.h.value = s[2]; o.kg.value = s[3]; } } }, META.packageTypes.map(([v, l]) => h('option', { value: v }, l))));
    const inp = (k, ph, lbl) => h('label', { class: 'mini' }, lbl, set(k, h('input', { inputmode: 'decimal', placeholder: ph, 'aria-label': lbl })));
    const row = h('div', { class: 'pkg card-in' }, h('div', { class: 'pkg-h' }, h('b', {}, 'Package'), pk.length ? h('button', { type: 'button', class: 'rm', 'aria-label': 'Remove package', onclick: () => { pk.splice(pk.indexOf(o), 1); row.remove(); } }, '×') : null),
      h('div', { class: 'pkg-g' }, h('label', { class: 'mini span2' }, 'Type', type), inp('qty', '1', 'Quantity'), inp('kg', '1.0', 'Weight (kg)'), inp('l', '', 'Length (cm)'), inp('w', '', 'Width (cm)'), inp('h', '', 'Height (cm)')));
    o.qty.value = 1; o.row = row; type.value = 'small'; const s = typeSizes.small; o.l.value = s[0]; o.w.value = s[1]; o.h.value = s[2]; o.kg.value = s[3]; pk.push(o); $id('pkgs').append(row);
  }
  pkgRow();
  { const qs = new URLSearchParams(location.search), f = qs.get('from'), t = qs.get('to'), kg = Number(qs.get('kg')); if (f) $id('oci').value = f.slice(0, 60); if (t) $id('dci').value = t.slice(0, 60); if (kg > 0 && kg <= 1000 && pk[0]) { pk[0].kg.value = kg; } }
  $id('addpkg').onclick = () => { if (pk.length >= META.maxPackages) return; pkgRow(); };
  const rtype = () => { const dom = $id('oc').value === $id('dc').value; $id('rtype').textContent = dom ? 'Domestic shipment' : 'International shipment: customs documents will be required'; $id('rtype').className = 'route-type ' + (dom ? 'dom' : 'intl'); };
  $id('oc').onchange = $id('dc').onchange = rtype; rtype();
  $id('rf').onsubmit = async e => {
    e.preventDefault(); $id('rerr').textContent = ''; const b = $id('calc'); b.disabled = true; b.textContent = 'Calculating…';
    const body = { origin: { country: $id('oc').value, city: $id('oci').value, postal: $id('op').value }, destination: { country: $id('dc').value, city: $id('dci').value, postal: $id('dp').value }, shipDate: $id('sdate').value, pickup: $id('pickup').checked, declaredValue: $id('declared').value, contents: $id('contents').value,
      packages: pk.map(p => ({ type: p.type.value, qty: p.qty.value, weightKg: p.kg.value, length: p.l.value, width: p.w.value, height: p.h.value })) };
    try { const r = await fetch('/api/rates/quote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Could not calculate'); LAST = j; show(j); }
    catch (x) { $id('rerr').textContent = x.message === 'Failed to fetch' ? 'No connection. Please try again.' : x.message; }
    b.disabled = false; b.textContent = 'Calculate rates';
  };
  const picked = new Set();
  function show(j) {
    picked.clear(); const box = $id('results');
    const head = h('div', { class: 'res-head' }, h('div', {}, h('h2', {}, `${j.route.origin.city}, ${j.route.origin.country_name} → ${j.route.destination.city}, ${j.route.destination.country_name}`), h('p', { class: 'muted' }, `${j.domestic ? 'Domestic' : 'International'} · ${j.totalPackages} package${j.totalPackages > 1 ? 's' : ''} · ship date ${dstr(j.shipDate)}${j.remoteArea ? ' · remote area' : ''}`)), h('span', { class: 'badge express' }, 'Indicative estimate'));
    const cards = j.services.map(s => h('article', { class: 'card res-card ' + s.tier }, h('div', { class: 'rc-top' }, h('span', { class: 'rc-tier' }, s.tier), h('h3', {}, s.name)), h('div', { class: 'rc-price' }, money(s.total, s.currency)),
      h('ul', { class: 'rc-facts' }, h('li', {}, icon('clock', 16), `${s.transit.min === s.transit.max ? s.transit.min : s.transit.min + '–' + s.transit.max} ${s.transit.unit}`), h('li', {}, icon('truck', 16), `Estimated delivery ${s.estimatedDelivery.from === s.estimatedDelivery.to ? dstr(s.estimatedDelivery.from) : dstr(s.estimatedDelivery.from) + ' – ' + dstr(s.estimatedDelivery.to)}`), h('li', {}, icon('package', 16), `Chargeable weight ${s.chargeableKg} kg`), h('li', {}, icon('home', 16), s.pickupAvailable ? 'Doorstep pickup available' : 'Drop-off only')),
      h('details', {}, h('summary', {}, 'Price breakdown'), h('table', { class: 'bd' }, s.breakdown.map(x => h('tr', {}, h('td', {}, x.label), h('td', {}, money(x.amount, s.currency)))), h('tr', { class: 'tot' }, h('td', {}, 'Total'), h('td', {}, money(s.total, s.currency))))),
      s.notes.map(n => h('p', { class: 'muted small' }, n)), h('label', { class: 'chk cmp' }, h('input', { type: 'checkbox', onchange: e => { e.target.checked ? picked.add(s.code) : picked.delete(s.code); compare(); } }), 'Compare')));
    const un = j.unavailable.length ? h('div', { class: 'unav' }, h('b', {}, 'Not available for this shipment'), j.unavailable.map(u => h('p', {}, h('b', {}, u.name + ': '), u.reasons.join(' · ')))) : null;
    fill(box, head, j.services.length ? h('div', { class: 'res-grid' }, cards) : h('div', { class: 'card empty' }, h('b', {}, 'No service is available for this route and parcel'), h('span', {}, 'Try another destination or change the package details.')), h('div', { id: 'cmp' }), un, h('p', { class: 'muted small' }, j.disclaimer));
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function compare() {
    const sel = LAST.services.filter(s => picked.has(s.code)), el = $id('cmp'); if (sel.length < 2) { fill(el); return; }
    const rows = [['Price', s => money(s.total, s.currency)], ['Transit', s => `${s.transit.min}–${s.transit.max} ${s.transit.unit}`], ['Estimated delivery', s => dstr(s.estimatedDelivery.from) + ' – ' + dstr(s.estimatedDelivery.to)], ['Chargeable weight', s => s.chargeableKg + ' kg'], ['Pickup', s => (s.pickupAvailable ? 'Available' : 'Drop-off only')], ['Customs', s => (s.customs ? 'Documents required' : 'Not required')]];
    fill(el, h('div', { class: 'card cmp-card' }, h('h3', {}, 'Side-by-side comparison'), h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, ''), sel.map(s => h('th', {}, s.name)))), h('tbody', {}, rows.map(([l, f]) => h('tr', {}, h('td', {}, h('b', {}, l)), sel.map(s => h('td', {}, f(s)))))))))); 
  }
})();
