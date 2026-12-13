'use strict';
const token = location.pathname.split('/').pop(); let etag = null, prev = null, last = null;
$('#ld').replaceWith(icon('package', 32));
const STAGES = ['imported', 'assigned', 'picked_up', 'out_for_delivery', 'delivered'], SHORT = ['Registered', 'Assigned', 'Picked up', 'Out for delivery', 'Delivered'];
const HEAD = {
  imported: 'Your parcel is registered', assigned: 'A driver has been assigned', picked_up: 'Picked up by the driver', out_for_delivery: 'Out for delivery today',
  delivered: 'Delivered. Enjoy!', failed: 'We could not deliver your parcel'
};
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
      h('h2', {}, HEAD[st]), h('p', { class: 'muted mt' }, sub)),
    h('div', { class: 'rt', role: 'img', 'aria-label': 'Progress: ' + d.statusLabel }, h('div', { class: 'fillbar', style: `width:${fillPct}%` }), !end ? h('div', { class: 'rt-truck', style: `left:${10 + fillPct}%` }, icon('truck', 28)) : null, nodes),
    d.delayed && !end ? h('div', { class: 'notice' }, icon('clock', 18), h('div', {}, 'Running a little late', h('small', {}, 'Thank you for your patience. The driver is working through today\'s route.'))) : null,
    failed && d.failure ? h('div', { class: 'notice bad' }, icon('alert', 18), h('div', {}, 'Delivery failed: ' + (d.failure.reason || 'Delivery problem'), d.failure.note ? h('small', {}, '"' + d.failure.note + '"') : null, h('small', {}, 'We will contact you to arrange a new delivery.'))) : null,
    st === 'delivered' ? h('div', { class: 'notice ok' }, icon('check', 18), h('div', {}, 'Delivered' + (d.updatedAt ? ' at ' + hm(d.updatedAt) : ''), d.deliveryNote ? h('small', {}, '"' + d.deliveryNote + '"') : null, d.hasProof ? h('small', {}, 'Proof of delivery was recorded by the driver.') : null)) : null,
    h('h4', { class: 'muted mt2 small', style: 'text-transform:uppercase;letter-spacing:.07em' }, 'Parcel details'), h('dl', { class: 'info mt' }, rows.map(r => [h('dt', {}, r[0]), h('dd', {}, r[1])])),
    h('h4', { class: 'muted mt2 small', style: 'text-transform:uppercase;letter-spacing:.07em' }, 'Delivery progress'),
    h('ul', { class: 'tl mt' }, d.timeline.map((t, i) => h('li', { class: t.status + (i === d.timeline.length - 1 ? ' now' : '') }, t.label, h('small', {}, dt(t.at)), t.reason ? h('small', {}, 'Reason: ' + t.reason) : null, t.note ? h('small', {}, '"' + t.note + '"') : null))));
  document.title = d.trackingNumber + ' · ' + d.statusLabel;
  if (prev && prev !== 'delivered' && st === 'delivered') confetti(); prev = st;
}
async function load() {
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
