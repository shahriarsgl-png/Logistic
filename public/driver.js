'use strict';
const TK = 'sr_dtoken', LS = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } }, SV = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const NEXT = { assigned: ['picked_up'], picked_up: ['out_for_delivery'], out_for_delivery: ['delivered', 'failed'] };
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12));
const api = makeApi(TK, null);
let parcels = LS('sr_dparcels') || [], queue = LS('sr_dqueue') || [], reasons = ['Customer unavailable', 'Incorrect address', 'Customer refused parcel', 'Unable to access location', 'Other'], tabSet = false, pks = LS('sr_dpickups') || [], pkReasons = ['Sender not available', 'Parcel not ready', 'Wrong or incomplete address', 'Cannot access the location', 'Other'], tab = 'todo', flushing = false, retryT = null, backoff = 5000, acks = [];
const isFinal = s => s === 'delivered' || s === 'failed';
$('#out').append(icon('logout')); if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

// ---------- auth ----------
async function showLogin() {
  localStorage.removeItem(TK); $('#app').classList.add('hide'); $('#login').classList.remove('hide');
  try { const d = await api('/api/auth/drivers'); fill($('#who'), d.map(x => h('option', { value: x.id }, x.name))); $('#lerr').textContent = ''; } catch { $('#lerr').textContent = 'No connection. Check your signal and reload.'; }
}
function showApp() { $('#login').classList.add('hide'); $('#app').classList.remove('hide'); render(); refresh(); flush(); }
$('#lf').onsubmit = async e => {
  e.preventDefault(); $('#lerr').textContent = '';
  try { const r = await api('/api/auth/login', { method: 'POST', body: { role: 'driver', driverId: $('#who').value, pin: $('#pin').value } }); if (LS('sr_dname') !== r.name) { parcels = []; queue = []; SV('sr_dparcels', []); SV('sr_dqueue', []); } SV('sr_dname', r.name); localStorage.setItem(TK, r.token); $('#pin').value = ''; showApp(); }
  catch (x) { $('#lerr').textContent = x.offline ? 'No connection. Please try again.' : x.message; }
};
$('#out').onclick = () => { if (queue.length && !confirm(queue.length + ' update(s) are not sent yet and will be lost if you sign out. Sign out anyway?')) return; if (typeof geoStop === 'function') geoStop(true); showLogin(); };

// ---------- data ----------
async function refresh(manual) {
  try { const r = await api('/api/driver/parcels'); parcels = r.parcels; reasons = r.failReasons || reasons; SV('sr_dparcels', parcels); setNet(true); try { const k = await api('/api/driver/pickups'); pks = k.pickups; pkReasons = k.failReasons || pkReasons; SV('sr_dpickups', pks); if (!tabSet && pks.some(k => k.status === 'assigned' || k.status === 'enroute')) tab = 'pk'; } catch (e2) { if (e2.status === 401) throw e2; } render(); if (manual) toast('Up to date', 'ok', 1400); }
  catch (e) { if (e.status === 401) return showLogin(); setNet(false); if (manual) toast('Offline: showing your saved list'); }
}
function setNet(on) {
  const c = $('#net'); c.textContent = on ? 'Online' : 'Offline'; c.className = 'chip ' + (on ? 'ok' : 'bad'); const o = $('#offline'); o.classList.toggle('hide', on);
  fill(o, icon('alert', 18), 'No signal. Updates are saved on this phone and are sent automatically. They count as saved only after the server confirms.');
}
// what the driver sees = server data + updates still waiting to be confirmed
function effective() {
  return parcels.map(p => { let st = p.status, wait = false; for (const e of queue) if (e.parcelId === p.id) { wait = true; if (e.kind === 'status' && (NEXT[st] || []).includes(e.status)) st = e.status; } return { ...p, status: st, waiting: wait }; });
}
function ring(done, total) {
  const C = 2 * Math.PI * 40, off = total ? C * (1 - done / total) : C, el = h('div', { class: 'ring' });
  el.innerHTML = `<svg width="96" height="96" viewBox="0 0 96 96" aria-hidden="true"><circle cx="48" cy="48" r="40" fill="none" stroke="var(--line)" stroke-width="9"/><circle cx="48" cy="48" r="40" fill="none" stroke="var(--teal)" stroke-width="9" stroke-linecap="round" stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}" style="transition:stroke-dashoffset .6s"/></svg>`;
  el.append(h('div', { class: 'rv' }, String(done), h('small', {}, 'of ' + total))); return el;
}
// ---------- live location (opt-in; sent only while a parcel is out for delivery) ----------
let sharing = LS('sr_dshare') === true, watchId = null, lastSent = 0, geoMsg = '';
const sendLoc = body => api('/api/driver/location', { method: 'POST', body }).catch(() => {});
function geoStop(clear) { if (watchId != null) { navigator.geolocation.clearWatch(watchId); watchId = null; } if (clear) sendLoc({ stop: true }); }
function geoSync(out) {
  if (!('geolocation' in navigator)) { geoMsg = 'This device cannot share location.'; return; }
  if (sharing && out && watchId == null) {
    geoMsg = 'Waiting for GPS…';
    watchId = navigator.geolocation.watchPosition(pos => {
      geoMsg = 'Sharing your location with customers whose parcel is out for delivery.'; const n = Date.now();
      if (n - lastSent >= 15000 && navigator.onLine) { lastSent = n; sendLoc({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }); }
      const g = $('#geo small'); if (g) g.textContent = geoMsg;
    }, err => { geoMsg = err.code === 1 ? 'Location permission was denied. Allow it in your browser settings.' : 'Could not get your location.'; if (err.code === 1) { sharing = false; SV('sr_dshare', false); geoStop(false); } renderGeo(out); }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
  } else if ((!sharing || !out) && watchId != null) geoStop(true);
}
function renderGeo(out) {
  fill($('#geo'), h('button', { class: 'btn ' + (sharing ? 'teal' : 'ghost'), onclick: () => { sharing = !sharing; SV('sr_dshare', sharing); if (!sharing) { geoMsg = ''; geoStop(true); } render(); } }, icon('pin', 17), sharing ? 'Sharing live location (tap to stop)' : 'Share my live location'),
    h('small', { class: 'muted', style: 'display:block;margin-top:6px' }, sharing ? (out ? geoMsg : 'Will start sharing when you start your route.') : 'Optional. Customers see a map only while their parcel is out for delivery.'));
}
function render() {
  const all = effective(), todo = all.filter(p => !isFinal(p.status)), done = all.filter(p => isFinal(p.status)), n = s => all.filter(p => p.status === s).length;
  $('#ring').replaceWith(Object.assign(ring(done.length, all.length), { id: 'ring' })); $('#hello').textContent = 'Hi ' + (LS('sr_dname') || 'driver').split(' ')[0] + ', here is your route';
  fill($('#mini'), [[n('delivered'), 'delivered'], [n('failed'), 'failed'], [todo.length, 'to do']].map(([v, l]) => h('span', {}, h('b', {}, v), l)));
  const a = n('assigned'), pk = n('picked_up');
  { const out = n('out_for_delivery') > 0; geoSync(out); renderGeo(out); }
  fill($('#bulk'), a ? h('button', { class: 'btn', onclick: () => bulk('assigned', 'picked_up') }, icon('package', 17), `Pick up all (${a})`) : null, pk ? h('button', { class: 'btn teal', onclick: () => bulk('picked_up', 'out_for_delivery') }, icon('play', 17), `Start route (${pk})`) : null, h('button', { class: 'btn ghost', onclick: () => refresh(true) }, icon('refresh', 17), 'Refresh'));
  const openPk = pks.filter(k => k.status === 'assigned' || k.status === 'enroute').length;
  fill($('#tabs'), [['pk', `Pickups (${openPk})`], ['todo', `Deliveries (${todo.length})`], ['done', `Done (${done.length})`]].map(([k, l]) => h('button', { class: tab === k ? 'on' : '', onclick: () => { tab = k; tabSet = true; render(); } }, l)));
  const q = $('#q'); q.classList.toggle('hide', !queue.length); q.textContent = queue.length + ' waiting to send';
  if (tab === 'pk') return fill($('#list'), pks.length ? pks.map(pkCard) : h('div', { class: 'card empty' }, icon('package', 36), h('b', {}, 'No pickups assigned'), 'When the dispatcher assigns you a customer pickup, it shows here. Tap Refresh to check.'));
  const list = (tab === 'todo' ? todo : done.sort((x, y) => y.statusAt - x.statusAt));
  fill($('#list'), list.length ? list.map((p, i) => card(p, tab === 'todo' && i === 0)) : h('div', { class: 'card empty' }, icon(all.length ? 'check' : 'package', 36), h('b', {}, !all.length ? 'No parcels assigned yet' : tab === 'todo' ? 'All stops completed. Great work!' : 'Nothing completed yet'), !all.length ? 'Tap refresh when the dispatcher has assigned your route.' : ''));
}
function card(p, next) {
  const open = !isFinal(p.status), late = open && p.delayed;
  const primary = { assigned: ['picked_up', 'Mark picked up', 'package'], picked_up: ['out_for_delivery', 'Out for delivery', 'truck'] }[p.status];
  return h('div', { class: `dcard ${p.status}` + (next ? ' next' : '') },
    next ? h('div', { class: 'nl' }, 'Next stop') : null,
    h('div', { class: 'stop-top' }, h('h3', {}, p.recipient), badge(p.status)),
    h('div', { class: 'meta mono' }, icon('box', 14), p.trackingNumber, p.isSample ? h('span', { class: 'tag sample' }, 'SAMPLE') : null, p.attempt > 1 ? h('span', { class: 'tag', style: 'background:var(--warn-bg);color:var(--warn)' }, 'ATTEMPT ' + p.attempt) : null),
    h('div', { class: 'meta' }, icon('pin', 14), p.address), h('div', { class: 'meta' }, icon('package', 14), [p.shop, p.description, p.weightKg ? p.weightKg + ' kg' : ''].filter(Boolean).join(' · ')),
    h('div', { class: 'meta' + (late ? ' warn' : '') }, icon('clock', 14), p.due ? 'Deliver by ' + p.due : 'Any time today', late ? h('span', { class: 'badge delay' }, 'Late') : null, p.waiting ? h('span', { class: 'badge sync' }, 'Waiting to send') : null),
    p.status === 'failed' ? h('div', { class: 'meta bad' }, icon('alert', 14), (p.failureReason || 'Failed') + ' · the dispatcher will schedule a retry') : null,
    h('div', { class: 'links' }, h('a', { class: 'btn ghost sm', href: 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(p.address), target: '_blank', rel: 'noopener' }, icon('nav', 15), 'Navigate'), p.phone ? h('a', { class: 'btn ghost sm', href: 'tel:' + p.phone }, icon('phone', 15), 'Call') : null, h('button', { class: 'btn ghost sm', onclick: () => details(p) }, icon('list', 15), 'Details')),
    primary ? h('div', { class: 'acts one' }, h('button', { class: 'btn lg', onclick: () => enqueue(p, { kind: 'status', status: primary[0] }, primary[1]) }, icon(primary[2], 19), primary[1])) : null,
    p.status === 'out_for_delivery' ? h('div', { class: 'acts' }, h('button', { class: 'btn ok lg', onclick: () => complete(p, 'delivered') }, icon('check', 20), 'Delivered'), h('button', { class: 'btn bad lg', onclick: () => complete(p, 'failed') }, icon('x', 20), 'Failed')) : null);
}
// ---------- customer pickups (collect parcels from the sender) ----------
function pkCard(k) {
  const open = k.status === 'assigned' || k.status === 'enroute', cls = { assigned: 'assigned', enroute: 'out_for_delivery', picked_up: 'delivered', failed: 'failed' }[k.status] || 'assigned';
  const addr = [k.address, k.city, k.postal].filter(Boolean).join(', ');
  return h('div', { class: 'dcard ' + cls },
    h('div', { class: 'stop-top' }, h('h3', {}, k.contactName), h('span', { class: 'badge ' + cls }, icon(open ? 'package' : k.status === 'failed' ? 'x' : 'check', 13), k.statusLabel)),
    h('div', { class: 'meta mono' }, icon('box', 14), k.ref, h('span', { class: 'tag' }, 'PICKUP')),
    h('div', { class: 'meta' }, icon('pin', 14), addr), h('div', { class: 'meta' }, icon('clock', 14), `${k.date} · ${k.slot}`), h('div', { class: 'meta' }, icon('package', 14), `${k.packages} package${k.packages > 1 ? 's' : ''}` + (k.parcels.length ? ' · ' + k.parcels.map(p => p.tracking).join(', ') : '')),
    k.instructions ? h('div', { class: 'meta' }, icon('note', 14), k.instructions) : null,
    k.status === 'failed' ? h('div', { class: 'meta bad' }, icon('alert', 14), (k.failureReason || 'Failed') + ' · the dispatcher will reschedule') : null,
    h('div', { class: 'links' }, h('a', { class: 'btn ghost sm', href: 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(addr), target: '_blank', rel: 'noopener' }, icon('nav', 15), 'Navigate'), k.contactPhone ? h('a', { class: 'btn ghost sm', href: 'tel:' + k.contactPhone }, icon('phone', 15), 'Call') : null),
    open ? [h('div', { class: 'acts' }, k.status === 'assigned' ? h('button', { class: 'btn ghost lg', onclick: () => pkAct(k, 'enroute') }, icon('truck', 19), 'On my way') : null, h('button', { class: 'btn ok lg', onclick: () => pkAct(k, 'picked_up') }, icon('check', 20), 'Picked up'), ), h('button', { class: 'btn ghost block mt', style: 'color:var(--bad,#C62828);border-color:currentColor', onclick: () => pkFail(k) }, icon('x', 17), 'Could not collect')] : null);
}
async function pkAct(k, action, extra) {
  try { await api('/api/driver/pickups/' + k.id, { method: 'POST', body: { action, requestId: uuid(), ...extra } }); toast(action === 'picked_up' ? 'Pickup confirmed. The sender is notified.' : action === 'enroute' ? 'Marked on the way' : 'Saved', 'ok'); refresh(); return true; }
  catch (e) { toast(e.offline ? 'No signal. Pickup updates need a connection, try again.' : e.message, 'err', 5000); if (!e.offline) refresh(); return false; }
}
function pkFail(k) {
  let reason = pkReasons[0]; const note = h('textarea', { rows: 2, maxlength: 300, placeholder: 'What happened? (required if the reason is Other)' });
  const chips = h('div', { class: 'chipsel' }, pkReasons.map((r, i) => h('button', { type: 'button', class: i === 0 ? 'on' : '', onclick: e => { reason = r; $$('button', chips).forEach(b => b.classList.toggle('on', b === e.currentTarget)); } }, r)));
  const L = openLayer('center', [h('div', { class: 'panel-h' }, h('div', { style: 'flex:1' }, h('h2', {}, 'Could not collect'), h('div', { class: 'meta' }, icon('pin', 14), k.contactName + ' · ' + k.ref)), h('button', { class: 'iconbtn dark', 'aria-label': 'Close', onclick: () => L.close() }, icon('x'))),
    h('label', { class: 'lbl' }, 'Reason'), chips, h('label', { class: 'lbl' }, 'Note'), note,
    h('button', { class: 'btn lg block mt2 bad', onclick: async () => { if (reason === 'Other' && !note.value.trim()) return toast('Please describe the problem in the note', 'err'); if (await pkAct(k, 'failed', { reason, note: note.value.trim() })) L.close(); } }, icon('x', 20), 'Confirm')]);
}
function details(p) {
  const L = openLayer('center', [h('div', { class: 'panel-h' }, h('div', { style: 'flex:1' }, h('h2', {}, p.recipient), h('div', { class: 'meta mono' }, p.trackingNumber)), h('button', { class: 'iconbtn dark', 'aria-label': 'Close', onclick: () => L.close() }, icon('x'))),
    badge(p.status), h('dl', { class: 'info mt' }, [['Address', p.address], ['Phone', p.phone || '-'], ['Parcel', p.description || '-'], ['Weight', p.weightKg ? p.weightKg + ' kg' : '-'], ['Shop', p.shop], ['Deliver by', p.due || 'Any time'], ['Attempt', '#' + p.attempt]].map(r => [h('dt', {}, r[0]), h('dd', {}, r[1])])),
    h('h4', {}, 'History'), h('ul', { class: 'tl' }, p.history.map(e => h('li', { class: e.kind === 'note' ? 'warn' : e.status || 'imported' }, e.kind === 'note' ? 'My note' : e.label || e.kind, h('small', {}, [dt(e.at), e.reason ? ' · ' + e.reason : '', e.note ? ' · ' + e.note : ''])))),
    isFinal(p.status) ? null : h('button', { class: 'btn ghost block mt2', onclick: () => { L.close(); note(p); } }, icon('note', 16), 'Add a delay note for the dispatcher')]);
}

// ---------- actions ----------
function persist() { try { SV('sr_dqueue', queue); return true; } catch { toast('Phone storage is full. Remove the photo and try again.', 'err'); return false; } }
function enqueue(p, ev, label) {
  queue.push({ eventId: uuid(), parcelId: p.id, at: Date.now(), ...ev }); if (!persist()) { queue.pop(); return false; }
  render(); toast(`${label || 'Update'} queued. Sending…`); flush(); return true;
}
function bulk(from, to) { const list = effective().filter(p => p.status === from); list.forEach(p => queue.push({ eventId: uuid(), parcelId: p.id, kind: 'status', status: to, at: Date.now() })); persist(); render(); toast(`${list.length} update(s) queued. Sending…`); flush(); }
function complete(p, status) {
  let photo = null, reason = reasons[0];
  const note = h('textarea', { rows: 2, maxlength: 300, placeholder: status === 'delivered' ? 'e.g. Left with the concierge' : 'What happened? (required if the reason is Other)' }), prev = h('img', { class: 'proof hide', alt: 'Photo preview', style: 'cursor:default' });
  const chips = h('div', { class: 'chipsel' }, reasons.map((r, i) => h('button', { type: 'button', class: i === 0 ? 'on' : '', onclick: e => { reason = r; $$('button', chips).forEach(b => b.classList.toggle('on', b === e.currentTarget)); } }, r)));
  const file = h('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'hide', onchange: async e => { if (e.target.files[0]) { try { photo = await shrink(e.target.files[0]); prev.src = photo; prev.classList.remove('hide'); } catch { toast('Could not read that photo', 'err'); } } } });
  const L = openLayer('center', [h('div', { class: 'panel-h' }, h('div', { style: 'flex:1' }, h('h2', {}, status === 'delivered' ? 'Confirm delivery' : 'Failed delivery'), h('div', { class: 'meta' }, icon('pin', 14), p.recipient + ' · ' + p.address)), h('button', { class: 'iconbtn dark', 'aria-label': 'Close', onclick: () => L.close() }, icon('x'))),
    status === 'failed' ? [h('label', { class: 'lbl' }, 'Reason'), chips] : null, h('label', { class: 'lbl' }, status === 'failed' ? 'Failure note (note or photo required)' : 'Delivery note (optional)'), note,
    h('label', { class: 'lbl' }, status === 'delivered' ? 'Proof of delivery photo (required)' : 'Proof photo (optional)'), h('button', { type: 'button', class: 'btn ghost block', onclick: () => file.click() }, icon('camera', 18), photo ? 'Change photo' : status === 'delivered' ? 'Take proof photo' : 'Take or choose a photo'), file, prev,
    h('button', { class: 'btn lg block mt2 ' + (status === 'delivered' ? 'ok' : 'bad'), onclick: () => {
      if (status === 'delivered' && !photo) return toast('Take a photo of the delivered parcel as proof', 'err');
      if (status === 'failed' && reason === 'Other' && !note.value.trim()) return toast('Please describe the problem in the note', 'err');
      if (status === 'failed' && !note.value.trim() && !photo) return toast('Add a note or a photo as proof', 'err');
      if (enqueue(p, { kind: 'status', status, note: note.value.trim(), reason: status === 'failed' ? reason : undefined, photo }, status === 'delivered' ? 'Delivery' : 'Failed delivery')) L.close(); } }, icon(status === 'delivered' ? 'check' : 'x', 20), 'Confirm')]);
}
function note(p) {
  const t = h('textarea', { rows: 3, maxlength: 300, placeholder: 'e.g. Heavy traffic, will arrive about 30 minutes late' });
  const L = openLayer('center', [h('div', { class: 'panel-h' }, h('div', { style: 'flex:1' }, h('h2', {}, 'Delay note'), h('div', { class: 'meta mono' }, p.trackingNumber)), h('button', { class: 'iconbtn dark', 'aria-label': 'Close', onclick: () => L.close() }, icon('x'))), t,
    h('button', { class: 'btn lg block mt', onclick: () => { if (!t.value.trim()) return toast('Please write a note', 'err'); if (enqueue(p, { kind: 'note', note: t.value.trim() }, 'Note')) L.close(); } }, 'Send note')]);
}
async function shrink(f) {
  const bmp = await createImageBitmap(f), sc = Math.min(1, 800 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
  c.width = Math.round(bmp.width * sc); c.height = Math.round(bmp.height * sc); c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  let q = 0.6, d = c.toDataURL('image/jpeg', q); while (d.length > 300000 && q > 0.2) { q -= 0.1; d = c.toDataURL('image/jpeg', q); } return d;
}

// ---------- reliable sending: FIFO queue, same eventId on every retry, server confirmation required ----------
async function flush() {
  if (flushing) return; flushing = true; clearTimeout(retryT);
  try {
    while (queue.length) {
      try {
        const r = await api('/api/driver/events', { method: 'POST', body: queue[0] }); const ev = queue.shift(); persist(); backoff = 5000; setNet(true);
        if (r.applied && ev.kind === 'status' && ev.status === 'delivered') acks.push('delivered'); else acks.push('ok');
        const p = parcels.find(x => x.id === ev.parcelId); if (p && r.parcel) Object.assign(p, r.parcel, { history: p.history }); SV('sr_dparcels', parcels); render();
      } catch (e) {
        if (e.status === 401) { showLogin(); break; }
        if (e.status && e.status < 500 && e.status !== 408 && e.status !== 429) { toast('Update not accepted: ' + e.message, 'err', 5000); queue.shift(); persist(); render(); refresh(); continue; }
        setNet(false); retryT = setTimeout(flush, backoff); backoff = Math.min(backoff * 2, 30000); break;
      }
    }
  } finally { flushing = false; }
  if (!queue.length && acks.length) {
    const n = acks.length, del = acks.includes('delivered'); acks = []; toast(`Saved: ${n} update${n > 1 ? 's' : ''} confirmed by the server`, 'ok');
    if (del) { const pop = h('div', { class: 'okpop' }, h('div', {}, icon('check', 64))); document.body.append(pop); setTimeout(() => pop.remove(), 1200); if (navigator.vibrate) navigator.vibrate(40); }
    refresh();
  } else if (!queue.length) refresh();
}
window.addEventListener('online', () => { backoff = 1000; flush(); }); window.addEventListener('offline', () => setNet(false));
setInterval(() => { if (!$('#app').classList.contains('hide')) (queue.length ? flush() : refresh()); }, 20000);
localStorage.getItem(TK) ? showApp() : showLogin();

loadHotlines().then(t => { if (t.driver) { const e = $('#dhot'); e.classList.remove('hide'); e.append('Need help? Call the driver hotline: ', h('a', { href: telHref(t.driver) }, t.driver)); } });
