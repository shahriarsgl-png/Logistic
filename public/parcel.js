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
// Live map: a small slippy map built from OpenStreetMap tiles (no map library). Shown only while out for delivery and the driver shares a location.
function liveCard(d) {
  if (d.status !== 'out_for_delivery' || d.international) return null;
  if (!d.live) return h('div', { class: 'notice' }, icon('pin', 18), h('div', {}, 'Live location', h('small', {}, 'The map appears here when your driver shares their location.')));
  const Z = 16, n = 2 ** Z, L = d.live, rad = L.lat * Math.PI / 180;
  const x = (L.lng + 180) / 360 * n, y = (1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2 * n, tx = Math.floor(x) - 1, ty = Math.floor(y) - 1;
  const tiles = []; for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) tiles.push(h('img', { src: `https://tile.openstreetmap.org/${Z}/${tx + i}/${ty + j}.png`, alt: '', width: 256, height: 256, loading: 'lazy', referrerpolicy: 'no-referrer', style: `position:absolute;left:${i * 256}px;top:${j * 256}px` }));
  const sheet = h('div', { style: `position:absolute;width:768px;height:768px;left:calc(50% - ${((x - tx) * 256).toFixed(1)}px);top:calc(50% - ${((y - ty) * 256).toFixed(1)}px)` }, tiles);
  const pin = h('div', { style: 'position:absolute;left:50%;top:50%;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;background:#FF8A00;border:3px solid #fff;box-shadow:0 0 0 3px rgba(16,47,96,.35),0 2px 6px rgba(0,0,0,.4)' });
  const mins = Math.max(0, Math.round((Date.now() - L.at) / 60000));
  return h('div', { class: 'card mt2', style: 'padding:14px 16px' }, h('b', {}, icon('truck', 16), ' Your driver is on the way'),
    h('div', { role: 'img', 'aria-label': 'Map showing the driver\'s latest location', style: 'position:relative;overflow:hidden;height:240px;border-radius:12px;margin-top:10px;background:#e8edf3' }, sheet, pin),
    h('div', { class: 'muted small mt' }, 'Driver location shared ' + (mins < 1 ? 'just now' : mins + ' min ago') + '. The map updates about every 15 seconds.'),
    h('div', { class: 'muted small' }, '© OpenStreetMap contributors'));
}
function pickupCard(d) {
  const k = d.pickup; if (!d.booking || !k) return null; const bad = k.status === 'failed', ok = k.status === 'picked_up';
  return h('div', { class: 'notice ' + (bad ? 'bad' : ok ? 'ok' : '') }, icon(ok ? 'check' : bad ? 'alert' : 'clock', 18), h('div', {}, 'Pickup: ' + k.label, h('small', {}, (k.date || '') + (k.slot ? ', ' + k.slot.replace('-', ' – ') : '') + (k.attempt > 1 ? ' (attempt ' + k.attempt + ')' : '')), bad && k.reason ? h('small', {}, 'Reason: ' + k.reason) : null, bad ? h('small', {}, 'We will contact the sender to arrange a new pickup.') : null, !ok && !bad ? h('small', {}, 'Please have the parcel ready at the pickup address.') : null));
}

const ISHORT = ['Booked', 'Collected', 'In transit', 'Customs', 'Delivered'];
const IHEAD = { export_processing: 'Being prepared for export', departed_origin: 'Left the origin country', in_transit: 'On its way', arrived_destination: 'Arrived in the destination country', customs_clearance: 'Going through customs', customs_hold: 'Held by customs', customs_cleared: 'Cleared customs', handed_local: 'With the local delivery partner', delivery_failed: 'Delivery attempt failed', delivered: 'Delivered. Enjoy!', returned: 'Returned to the sender' };
const ISUB = { export_processing: 'We are preparing the export paperwork.', departed_origin: 'The parcel has left the country.', in_transit: 'It is travelling to the destination country.', arrived_destination: 'Customs clearance is next.', customs_clearance: 'Customs is checking the declaration. This often takes 1 to 3 days.', customs_cleared: 'It will be handed to a local delivery partner shortly.', handed_local: 'It is out with the local delivery partner.', delivery_failed: 'The partner will try again, or contact the receiver.', delivered: 'The parcel was handed over successfully.', returned: 'The parcel is coming back to the sender.' };
function intlCards(d) {
  const I = d.international, C = I.customs, out = [];
  if (I.hold) out.push(h('div', { class: 'notice bad' }, icon('alert', 18), h('div', {}, 'Held by customs: ' + (I.hold.reason || 'More information needed'), I.hold.note ? h('small', {}, '"' + I.hold.note + '"') : null, h('small', {}, 'Our team will contact the sender about what is needed. Your parcel moves on again as soon as customs is satisfied.'))));
  out.push(h('div', { class: 'routecard' }, h('div', { class: 'rc-pt' }, icon('package', 18), h('span', {}, h('small', {}, 'From'), h('b', {}, `${I.from.city}, ${I.from.countryName}`))), h('div', { class: 'rc-line' }, d.service ? h('span', { class: 'badge' + (d.service === 'intl_exp' ? ' express' : '') }, d.service === 'intl_exp' ? 'Express' : 'Economy') : null), h('div', { class: 'rc-pt' }, icon('home', 18), h('span', {}, h('small', {}, 'To'), h('b', {}, `${I.to.city}, ${I.to.countryName}`)))));
  if (C) out.push(h('div', { class: 'card mt2', style: 'padding:14px 16px' }, h('b', {}, 'Customs declaration'), h('div', { class: 'muted small mt' }, `${C.contentLabel}. Total value ${new Intl.NumberFormat('en', { style: 'currency', currency: C.currency }).format(C.totalValue)}.`),
    h('ul', { class: 'mt', style: 'margin:8px 0 0;padding-left:18px' }, C.items.map(i => h('li', {}, `${i.qty} × ${i.description} (made in ${i.originCountry})`))), h('p', { class: 'muted small mt' }, C.incotermLabel + '. Duties and import taxes are set by the destination customs.')));
  return out;
}
function renderIntl(d) {
  const I = d.international, st = I.stage, picked = d.pickup && d.pickup.status === 'picked_up';
  const reach = st === 'delivered' || st === 'returned' ? 4 : ['customs_clearance', 'customs_hold', 'customs_cleared', 'handed_local', 'delivery_failed'].includes(st) ? 3 : ['departed_origin', 'in_transit', 'arrived_destination'].includes(st) ? 2 : st === 'export_processing' || picked ? 1 : 0;
  const end = st === 'delivered' || st === 'returned', bad = st === 'customs_hold' || st === 'delivery_failed' || st === 'returned', fillPct = 80 * reach / 4;
  const nodes = ISHORT.map((s, i) => h('div', { class: 'rt-node' + (i <= reach ? ' done' : '') + (i === reach && bad ? ' bad' : '') + (i === reach && !end && !bad ? ' cur' : '') }, h('i', {}, i <= reach ? icon(i === reach && bad ? 'x' : 'check', 15) : null), s === 'Delivered' && st === 'returned' ? 'Returned' : s));
  const head = st ? IHEAD[st] : picked ? 'Collected, awaiting export processing' : d.statusLabel, sub = st ? ISUB[st] : picked ? 'We will start the export processing shortly.' : 'Your booking is confirmed. Export starts after the pickup.';
  const rows = [['Service', d.service === 'intl_exp' ? 'International Express' : 'International Economy'], ['Parcel', d.description || '-'], ['Estimated delivery', d.estimate || '-'], ['Recipient', d.recipient], ['Latest update', d.updatedAt ? dt(d.updatedAt) : '-']];
  fill($('#box'),
    h('div', { class: 'thero' }, h('div', { class: 'tn' }, 'Tracking number'), h('div', { class: 'tnum mono' }, d.trackingNumber), h('div', { class: 'status-ic ' + (st === 'delivered' ? 'delivered' : bad ? 'failed' : picked || st ? 'out_for_delivery' : 'imported') }, icon(st === 'delivered' ? 'check' : bad ? 'alert' : 'package', 38)), h('h2', {}, head), h('p', { class: 'muted mt' }, sub)),
    h('div', { class: 'rt', role: 'img', 'aria-label': 'Progress: ' + d.statusLabel }, h('div', { class: 'fillbar', style: `width:${fillPct}%` }), !end ? h('div', { class: 'rt-truck', style: `left:${10 + fillPct}%` }, icon('truck', 28)) : null, nodes),
    ...intlCards(d), pickupCard(d), helpCard(d), rateCard(d), prefCard(d),
    h('h4', { class: 'muted mt2 small', style: 'text-transform:uppercase;letter-spacing:.07em' }, 'Shipment details'), h('dl', { class: 'info mt' }, rows.map(r => [h('dt', {}, r[0]), h('dd', {}, r[1])])),
    h('h4', { class: 'muted mt2 small', style: 'text-transform:uppercase;letter-spacing:.07em' }, 'Shipment progress'),
    h('ul', { class: 'tl mt' }, d.timeline.map((t, i) => h('li', { class: t.status + (i === d.timeline.length - 1 ? ' now' : '') }, t.label, h('small', {}, dt(t.at)), t.reason ? h('small', {}, 'Reason: ' + t.reason) : null, t.note ? h('small', {}, '"' + t.note + '"') : null))),
    h('p', { class: 'muted small mt2' }, 'Milestones are entered by our operations team and may appear a few hours after the event.'));
  document.title = d.trackingNumber + ' · ' + d.statusLabel; if (prev && prev !== 'delivered' && d.status === 'delivered') confetti(); prev = d.status;
}

function render(d) {
  if (d.international) return renderIntl(d);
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
    pickupCard(d), liveCard(d), helpCard(d), rateCard(d), prefCard(d),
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
