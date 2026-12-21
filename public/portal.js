'use strict';
// Staff portal: one sign-in for admins/dispatchers and drivers. Shows assigned and delivered orders, with proof photos.
const KEYS = { admin: 'sr_admin_token', driver: 'sr_dtoken' }, PK = 'sr_portal';
let role = localStorage.getItem(PK) || 'admin', pick = new URLSearchParams(location.search).get('as') === 'driver' ? 'driver' : role, tab = 'assigned', data = null, timer = null, photos = {};
const tokenKey = () => KEYS[role];
const api = (path, opts) => makeApi(tokenKey(), null)(path, opts);
$('#out').append(icon('logout'));

// ---------- sign in ----------
async function showLogin() {
  clearTimeout(timer); $('#app').classList.add('hide'); $('#login').classList.remove('hide'); $('#lerr').textContent = '';
  fill($('#who'), [['admin', 'Dispatcher / Admin'], ['driver', 'Driver']].map(([k, l]) => h('button', { type: 'button', role: 'tab', class: pick === k ? 'on' : '', 'aria-selected': pick === k, onclick: () => { pick = k; showLogin(); } }, l)));
  $('#f-admin').classList.toggle('hide', pick !== 'admin'); $('#f-driver').classList.toggle('hide', pick !== 'driver');
  if (pick === 'driver' && !$('#drv').options.length) { try { fill($('#drv'), (await makeApi('x', null)('/api/auth/drivers')).map(x => h('option', { value: x.id }, x.name))); } catch { $('#lerr').textContent = 'No connection. Check your signal and reload.'; } }
}
$('#lf').onsubmit = async e => {
  e.preventDefault(); $('#lerr').textContent = ''; const btn = $('#go'); btn.disabled = true;
  try {
    const body = pick === 'admin' ? { role: 'admin', username: $('#un').value.trim(), password: $('#pw').value } : { role: 'driver', driverId: $('#drv').value, pin: $('#pin').value };
    const r = await makeApi('x', null)('/api/auth/login', { method: 'POST', body });
    role = pick; localStorage.setItem(KEYS[role], r.token); localStorage.setItem(PK, role); $('#pw').value = ''; $('#pin').value = ''; showApp();
  } catch (x) { $('#lerr').textContent = x.offline ? 'No connection. Please try again.' : x.message; } finally { btn.disabled = false; }
};
$('#out').onclick = () => { localStorage.removeItem(KEYS[role]); localStorage.removeItem(PK); data = null; photos = {}; pick = role; showLogin(); };

// ---------- orders ----------
function showApp() {
  $('#login').classList.add('hide'); $('#app').classList.remove('hide');
  const c = $('#console'); c.href = role === 'driver' ? '/driver' : '/admin'; c.textContent = role === 'driver' ? 'Open driver app' : 'Open admin console';
  refresh();
}
async function refresh() {
  clearTimeout(timer);
  try { data = await api('/api/portal/orders'); render(); }
  catch (e) { if (e.status === 401 || e.status === 403) { localStorage.removeItem(KEYS[role]); pick = role; return showLogin(); } toast(e.offline ? 'Offline: showing the last loaded list' : e.message, 'err'); }
  timer = setTimeout(refresh, 20000);
}
function render() {
  const t = data.totals, isDrv = role === 'driver';
  $('#me').textContent = data.name + (isDrv ? ' · Driver' : ' · Staff'); $('#hello').textContent = isDrv ? 'Your orders' : 'All driver orders';
  fill($('#kpis'), [['assigned', 'Assigned orders', t.assigned, 'truck'], ['delivered', 'Delivered orders', t.delivered, 'check'], ['delivered', 'Delivered with proof photo', t.proofs, 'camera']].map(([c, l, n, i]) => h('div', { class: 'kpi ' + c }, icon(i, 20), h('b', {}, n), h('span', {}, l))));
  fill($('#tabs'), [['assigned', `Assigned (${t.assigned})`], ['delivered', `Delivered (${t.delivered})`]].map(([k, l]) => h('button', { class: tab === k ? 'on' : '', onclick: () => { tab = k; render(); } }, l)));
  const q = $('#q').value.trim().toLowerCase(), list = (tab === 'assigned' ? data.assigned : data.delivered).filter(p => !q || [p.trackingNumber, p.recipient, p.driver, p.address, p.shop].some(v => String(v || '').toLowerCase().includes(q)));
  const empty = !list.length && !q ? h('div', { class: 'card empty' }, icon(tab === 'assigned' ? 'truck' : 'check', 36), h('b', {}, tab === 'assigned' ? 'No assigned orders right now' : 'No delivered orders yet'),
    !isDrv && !t.assigned && !t.delivered ? h('div', { style: 'margin-top:10px' }, h('p', { class: 'muted small' }, 'There is no order data yet. For a demo, you can load sample orders. The sample deliveries include illustrated proof photos and are labelled SAMPLE.'), h('button', { class: 'btn', onclick: loadSample }, 'Load sample orders')) : null) : null;
  fill($('#list'), empty ? empty : list.length ? list.map(card) : h('div', { class: 'card empty' }, icon(tab === 'assigned' ? 'truck' : 'check', 36), h('b', {}, q ? 'No orders match your search' : tab === 'assigned' ? 'No assigned orders right now' : 'No delivered orders yet')));
}
async function loadSample(e) {
  const b = e.currentTarget; b.disabled = true;
  try { await api('/api/admin/sample', { method: 'POST', body: { action: 'load' } }); toast('Sample orders loaded'); await refresh(); } catch (x) { toast(x.message, 'err'); b.disabled = false; }
}
function card(p) {
  const done = p.status === 'delivered';
  return h('div', { class: 'dcard ' + p.status },
    h('div', { class: 'stop-top' }, h('h3', {}, p.recipient), badge(p.status)),
    h('div', { class: 'meta mono' }, icon('box', 14), p.trackingNumber, p.isSample ? h('span', { class: 'tag sample' }, 'SAMPLE') : null),
    h('div', { class: 'meta' }, icon('pin', 14), p.address), role === 'driver' ? null : h('div', { class: 'meta' }, icon('user', 14), p.driver || 'Unassigned'),
    h('div', { class: 'meta' }, icon('clock', 14), done ? 'Delivered ' + dt(p.statusAt) : p.due ? 'Deliver by ' + p.due : 'Any time today'),
    done && p.note ? h('div', { class: 'meta' }, icon('note', 14), p.note) : null,
    done ? proofBox(p) : null);
}
function proofBox(p) {
  if (!p.proofId) return h('div', { class: 'meta', style: 'color:var(--warn)' }, icon('camera', 14), 'No proof photo attached');
  const im = h('img', { class: 'proof', alt: 'Proof of delivery for ' + p.trackingNumber, style: 'cursor:zoom-in;max-height:170px;object-fit:cover;width:100%' });
  load(p.proofId).then(u => { im.src = u; im.onclick = () => zoom(u, p); }).catch(() => { im.replaceWith(h('div', { class: 'meta' }, 'Photo could not be loaded')); });
  return h('div', {}, h('div', { class: 'meta', style: 'margin-bottom:6px' }, icon('camera', 14), 'Proof of delivery'), im);
}
async function load(id) {
  if (photos[id]) return photos[id];
  const r = await fetch('/api/portal/proofs/' + id, { headers: { Authorization: 'Bearer ' + localStorage.getItem(tokenKey()) } }); if (!r.ok) throw new Error('photo');
  return (photos[id] = URL.createObjectURL(await r.blob()));
}
function zoom(u, p) { const L = openLayer('center', [h('div', { class: 'panel-h' }, h('div', { style: 'flex:1' }, h('h2', {}, 'Proof of delivery'), h('div', { class: 'meta mono' }, p.trackingNumber + ' · ' + p.recipient)), h('button', { class: 'iconbtn dark', 'aria-label': 'Close', onclick: () => L.close() }, icon('x'))), h('img', { src: u, alt: 'Proof of delivery photo', style: 'width:100%;border-radius:12px' })]); }
$('#q').oninput = () => data && render();
(localStorage.getItem(KEYS[role]) && pick === role ? showApp : showLogin)();
