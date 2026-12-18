'use strict';
$('#i0').replaceWith(icon('search', 20)); $('#i1').replaceWith(icon('grid', 24)); $('#i2').replaceWith(icon('truck', 24));
// Real, non-personal numbers from the database (counts only)
fetch('/api/public-stats').then(r => r.json()).then(t => {
  const items = [[t.total, 'Parcels handled'], [t.delivered, 'Delivered'], [t.successRate == null ? '-' : t.successRate + '%', 'Delivery success rate'], [t.shops, 'Partner shops']];
  fill($('#stats'), items.map(([v, l]) => h('div', { class: 'stat' }, h('b', {}, v), h('span', {}, l))));
}).catch(() => { $('.statsbar').classList.add('hide'); });
$('#f').onsubmit = async e => {
  e.preventDefault(); const b = $('#go'); b.disabled = true; $('#err').textContent = '';
  try {
    const r = await fetch('/api/lookup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tracking: $('#tn').value, phone4: $('#p4').value }) });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Something went wrong. Please try again.'); location.href = '/t/' + j.token;
  } catch (x) { $('#err').textContent = x.message === 'Failed to fetch' ? 'No connection. Please check your internet and try again.' : x.message; b.disabled = false; }
};
fetch('/api/demo-links').then(r => r.json()).then(list => {
  if (!Array.isArray(list) || !list.length) return; const box = $('#demo'); box.classList.remove('hide');
  list.forEach(d => box.append(h('button', { type: 'button', onclick: () => { $('#tn').value = d.tracking; $('#p4').value = d.phone4; $('#f').requestSubmit(); } }, d.tracking)));
}).catch(() => {});

loadHotlines().then(t => {
  const box = $('#hot'), items = [['Customer hotline', 'Questions about your parcel', t.customer], ['Driver hotline', 'For SwiftRoute drivers', t.driver]].filter(x => x[2]);
  if (!items.length) return; box.classList.remove('hide');
  items.forEach(([title, sub, num]) => box.append(h('a', { class: 'card hot', href: telHref(num) }, h('span', { class: 'hl' }, title), h('b', {}, num), h('span', { class: 'muted small' }, sub))));
});

fetch('/api/rates/meta').then(r => r.json()).then(m => { const a = document.getElementById('n-cty'), b = document.getElementById('n-svc'); if (a) a.textContent = m.countries.length; if (b) b.textContent = m.services.length; }).catch(() => {});
