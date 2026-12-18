'use strict';
const token = location.pathname.split('/').pop(); let etag = null, prev = null, last = null;
$('#ld').replaceWith(icon('package', 32));
const STAGES = ['imported', 'assigned', 'picked_up', 'out_for_delivery', 'delivered'], SHORT = ['Registered', 'Assigned', 'Picked up', 'Out for delivery', 'Delivered'];
const HEAD = {
  imported: 'Your parcel is registered', assigned: 'A driver has been assigned', picked_up: 'Picked up by the driver', out_for_delivery: 'Out for delivery today',
  delivered: 'Delivered. Enjoy!', failed: 'We could not deliver your parcel'
};
let HOT = {}; loadHotlines().then(t => { HOT = t; if (last) load(true); });
const post = (path, body) => fetch('/api/track/' + encodeURIComponent(token) + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async r => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Something went wrong'); return j; });
function helpCard(d) {
  const rows = [];
  if (d.driver) rows.push(h('div', { class: 'row', style: 'justify-content:space-between;gap:10px' }, h('span', {}, icon('truck', 16), ' Your driver: ', h('b', {}, d.driver.name))));
  if (HOT.customer) rows.push(h('div', { class: 'row', style: 'justify-content:space-between;gap:10px' }, h('span', {}, d.status === 'failed' ? 'We will contact you to arrange a new attempt. Questions?' : 'Need help with this parcel?'), h('a', { class: 'btn ghost sm', href: telHref(HOT.customer) }, icon('phone', 15), 'Call ' + HOT.customer)));
  return rows.length ? h('div', { class: 'card mt2', style: 'padding:14px 16px;display:grid;gap:10px' }, rows) : null;
}
function rateCard(d) {
  if (d.status !== 'delivered') return null;
  if (d.rating) return h('div', { class: 'card mt2', style: 'padding:14px 16px' }, h('b', {}, 'Thank you for your feedback'), h('div', { class: 'muted small mt' }, 'You rated this delivery ' + d.rating.value + ' out of 5' + (d.rating.comment ? ': "' + d.rating.comment + '"' : '')));
  let val = 0; const stars = [1, 2, 3, 4, 5].map(n => h('button', { type: 'button', class: 'star', 'aria-label': n + ' star' + (n > 1 ? 's' : ''), onclick: () => { val = n; stars.forEach((b, i) => { b.textContent = i < n ? '★' : '☆'; }); } }, '☆'));
  const note = h('input', { placeholder: 'Tell us more (optional)', maxlength: 300 });
  return h('div', { class: 'card mt2', style: 'padding:14px 16px', id: 'rate' }, h('b', {}, 'Rate your delivery'), h('div', { class: 'stars mt' }, stars), h('div', { class: 'mt' }, note),
    h('button', { class: 'btn mt', type: 'button', onclick: async () => { if (!val) return toast('Please choose 1 to 5 stars', 'err'); try { await post('/rate', { rating: val, comment: note.value }); toast('Thank you for rating!', 'ok'); etag = null; load(); } catch (e) { toast(e.message, 'err'); } } }, 'Send rating'));
}
function prefCard(d) {
  if (d.status === 'delivered') return null;
  const sel = h('select', { onchange: async e => { try { await post('/prefs', { pref: e.target.value }); toast('Saved', 'ok'); etag = null; } catch (x) { toast(x.message, 'err'); } } }, [['both', 'SMS and email'], ['sms', 'SMS only'], ['email', 'Email only'], ['none', 'No messages']].map(([v, l]) => h('option', { value: v }, l)));
  sel.value = d.notifyPref || 'both';
  return h('div', { class: 'card mt2', style: 'padding:14px 16px' }, h('label', { class: 'lbl', for: 'np' }, 'Send me updates by'), (sel.id = 'np', sel));
}
function pickupCard(d) {
  const k = d.pickup; if (!d.booking || !k) return null; const bad = k.status === 'failed', ok = k.status === 'picked_up';
  return h('div', { class: 'notice ' + (bad ? 'bad' : ok ? 'ok' : '') }, icon(ok ? 'check' : bad ? 'alert' : 'clock', 18), h('div', {}, 'Pickup: ' + k.label, h('small', {}, (k.date || '') + (k.slot ? ', ' + k.slot.replace('-', ' – ') : '') + (k.attempt > 1 ? ' (attempt ' + k.attempt + ')' : '')), bad && k.reason ? h('small', {}, 'Reason: ' + k.reason) : null, bad ? h('small', {}, 'We will contact the sender to arrange a new pickup.') : null, !ok && !bad ? h('small', {}, 'Please have the parcel ready at the pickup address.') : null));
}
function render(d) {
  const st = d.status, failed = st === 'failed', idx = STAGES.indexOf(failed ? 'out_for_delivery' : st) + (st === 'delivered' ? 0 : 0), end = failed || st === 'delivered';
  const reach = st === 'delivered' ? 4 : failed ? 4 : idx, fillPct = 80 * reach / 4;
  const nodes = STAGES.map((s, i) => h('div', { class: 'rt-node' + (i <= reach ? ' done' : '') + (i === 4 && failed ? ' bad' : '') + (i === reach && !end ? ' cur' : '') },
    h('i', {}, i <= reach ? icon(i === 4 && failed ? 'x' : 'check', 15) : null), i === 4 && failed ? 'Failed' : SHORT[i]));
  const sub = { imported: 'The shop has handed your parcel to SwiftRoute.', assigned: 'It will be picked up for delivery soon.', picked_up: 'It is with the driver and will go out for delivery next.',
    out_for_delivery: d.stopsAhead === 0 ? 'You are the next stop.' : d.stopsAhead > 0 ? `${d.stopsAhead} stop${d.stopsAhead > 1 ? 's' : ''} before yours.` : 'The driver is on the way.', delivered: 'Your parcel was handed over successfully.', failed: 'See the details below. We will arrange another attempt.' }[st];
  const rows = [['Shop', d.shop], ['Parcel', d.description || '-'], ['Delivery date', d.deliveryDate]];
  if (d.estimate) rows.push(['Estimated delivery', d.estimate]); if (d.attempt > 1) rows.push(['Delivery attempt', '#' + d.attempt]);
  rows.push(['Recipient', d.recipient], ['Latest update', d.updatedAt ? dt(d.updatedAt) : '-']);
  fill($('#box'),
    h('div', { class: 'thero' }, h('div', { class: 'tn' }, 'Tracking number'), h('div', { class: 'tnum mono' }, d.trackingNumber), h('div', { class: 'status-ic ' + st }, icon({ imported: 'list', assigned: 'user', picked_up: 'package', out_for_delivery: 'truck', delivered: 'check', failed: 'alert' }[st], 38)),
      h('h2', {}, d.booking && st === 'imported' ? (d.pickup && d.pickup.status === 'picked_up' ? 'Collected and being prepared' : d.statusLabel) : HEAD[st]), h('p', { class: 'muted mt' }, d.booking && st === 'imported' ? (d.pickup && d.pickup.status === 'picked_up' ? 'The courier collected your parcel. A driver will be assigned for delivery.' : 'Your booking is confirmed. Delivery starts after the pickup.') : sub)),
    h('div', { class: 'rt', role: 'img', 'aria-label': 'Progress: ' + d.statusLabel }, h('div', { class: 'fillbar', style: `width:${fillPct}%` }), !end ? h('div', { class: 'rt-truck', style: `left:${10 + fillPct}%` }, icon('truck', 28)) : null, nodes),
    d.delayed && !end ? h('div', { class: 'notice' }, icon('clock', 18), h('div', {}, 'Running a little late', h('small', {}, 'Thank you for your patience. The driver is working through today\'s route.'))) : null,
    failed && d.failure ? h('div', { class: 'notice bad' }, icon('alert', 18), h('div', {}, 'Delivery failed: ' + (d.failure.reason || 'Delivery problem'), d.failure.note ? h('small', {}, '"' + d.failure.note + '"') : null, h('small', {}, 'We will contact you to arrange a new delivery.'))) : null,
    st === 'delivered' ? h('div', { class: 'notice ok' }, icon('check', 18), h('div', {}, 'Delivered' + (d.updatedAt ? ' at ' + hm(d.updatedAt) : ''), d.deliveryNote ? h('small', {}, '"' + d.deliveryNote + '"') : null, d.hasProof ? h('small', {}, 'Proof of delivery was recorded by the driver.') : null)) : null,
    pickupCard(d), helpCard(d), rateCard(d), prefCard(d),
    h('div', { class: 'routecard' }, h('div', { class: 'rc-pt' }, icon('package', 18), h('span', {}, h('small', {}, 'From'), h('b', {}, d.route && d.route.from ? d.route.from : d.shop))), h('div', { class: 'rc-line' }, d.priority === 'express' ? h('span', { class: 'badge express' }, icon('bolt', 12), 'Express') : null), h('div', { class: 'rc-pt' }, icon('home', 18), h('span', {}, h('small', {}, 'To'), h('b', {}, d.route && d.route.to ? d.route.to : 'Your address')))),
    h('h4', { class: 'muted mt2 small', style: 'text-transform:uppercase;letter-spacing:.07em' }, 'Parcel details'), h('dl', { class: 'info mt' }, rows.map(r => [h('dt', {}, r[0]), h('dd', {}, r[1])])),
    h('h4', { class: 'muted mt2 small', style: 'text-transform:uppercase;letter-spacing:.07em' }, 'Delivery progress'),
    h('ul', { class: 'tl mt' }, d.timeline.map((t, i) => h('li', { class: t.status + (i === d.timeline.length - 1 ? ' now' : '') }, t.label, h('small', {}, dt(t.at)), t.reason ? h('small', {}, 'Reason: ' + t.reason) : null, t.note ? h('small', {}, '"' + t.note + '"') : null))));
  document.title = d.trackingNumber + ' · ' + d.statusLabel;
  if (prev && prev !== 'delivered' && st === 'delivered') confetti(); prev = st;
}
async function load(force) {
  if (force) etag = null;
  try {
    const r = await fetch('/api/track/' + encodeURIComponent(token), { headers: etag ? { 'If-None-Match': etag } : {} });
    if (r.status === 304) last = Date.now();
    else if (r.status === 404) { fill($('#box'), h('div', { class: 'empty' }, icon('search', 34), h('b', {}, 'Link not found'), 'Please check the link in your message, or', h('div', { class: 'mt' }, h('a', { class: 'btn', href: '/' }, 'Search by tracking number')))); $('#upd').textContent = ''; return; }
    else if (!r.ok) throw new Error('server'); else { etag = r.headers.get('ETag'); render(await r.json()); last = Date.now(); }
    $('#upd').textContent = 'Updated ' + hms(last); $('#upd').className = 'chip live';
  } catch { $('#upd').textContent = last ? 'Offline, showing last update ' + hm(last) : 'Cannot connect, retrying…'; $('#upd').className = 'chip bad'; }
}
(function loop() { if (!document.hidden) load(); setTimeout(loop, 8000 + Math.random() * 4000); })();
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
