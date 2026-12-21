'use strict';
const KEY = 'sr_admin_token';
const S = { route: 'dashboard', data: null, scope: localStorage.getItem('sr_scope') || 'all', lastOk: 0, es: null, t: null, layer: null, layerId: null, sel: new Set(), f: { q: '', status: '', driver: '', delayed: false, all: true }, nf: { channel: '', status: '', q: '', all: true }, report: null, photos: {}, ff: { all: true }, sort: { k: '', dir: 1 }, unreadOnly: false };
const api = makeApi(KEY, () => showLogin());
const isFinal = p => p.status === 'delivered' || p.status === 'failed';
const ROUTES = [['dashboard', 'Dashboard', 'grid'], ['parcels', 'Parcels', 'package'], ['failed', 'Failed Deliveries', 'alert'], ['drivers', 'Drivers', 'users'], ['import', 'Manifest Import', 'upload'], ['notifications', 'Notifications', 'bell'], ['pickups', 'Pickups', 'truck'], ['international', 'International', 'globe'], ['rates', 'Rates & Services', 'tag'], ['reports', 'Daily Reports', 'chart'], ['invoices', 'Invoices', 'list'], ['customers', 'Customers', 'user'], ['staff', 'Staff & Roles', 'shield']];
const NEEDS = { dashboard: 'ops', parcels: 'ops', failed: 'ops', drivers: 'ops', import: 'ops', notifications: 'ops', pickups: 'ops', international: 'ops', rates: 'rates', reports: 'reports', invoices: 'invoices', customers: 'customers', staff: 'staff' };
const allowed = k => !S.me || S.me.perms.includes(NEEDS[k]);
$('#menu').append(icon('menu')); $('#menu').onclick = () => { const o = document.body.classList.toggle('navopen'); $('.side').style.top = document.querySelector('.appbar').getBoundingClientRect().bottom + 'px'; $('#menu').setAttribute('aria-expanded', o); };
$('#main').addEventListener('click', () => document.body.classList.remove('navopen'));
$('#refresh').append(icon('refresh')); $('#out').append(icon('logout')); $('#scope').value = S.scope;

// ---------- auth ----------
function showLogin() { S.me = null; localStorage.removeItem(KEY); $('#app').classList.add('hide'); $('#login').classList.remove('hide'); if (S.es) S.es.close(); }
$('#lf').onsubmit = async e => {
  e.preventDefault(); $('#lerr').textContent = ''; const b = $('#go'); b.disabled = true;
  try { const r = await api('/api/auth/login', { method: 'POST', body: { role: 'admin', username: $('#un').value, password: $('#pw').value } }); localStorage.setItem(KEY, r.token); $('#pw').value = ''; start(); }
  catch (x) { $('#lerr').textContent = x.offline ? 'No connection. Please try again.' : x.message; } finally { b.disabled = false; }
};
$('#out').onclick = showLogin; $('#refresh').onclick = () => load(true);
$('#scope').onchange = e => { S.scope = e.target.value; localStorage.setItem('sr_scope', S.scope); load(); };
$('#date').onchange = () => load();

// ---------- data + live updates ----------
async function load(manual) {
  try {
    const all = (S.route === 'parcels' && S.f.all) || (S.route === 'failed' && S.ff.all); S.data = await api(`/api/admin/board?date=${all ? 'all' : $('#date').value}&scope=${S.scope}`); S.lastOk = Date.now();
    if (!$('#date').value) $('#date').value = S.data.date; tick();
    // Only rebuild the screen when something visible changed, so a click is never lost to a needless re-render
    const sig = JSON.stringify([S.data.parcels.map(p => [p.id, p.status, p.statusAt, p.driverId, p.delayed, p.attempt, p.hasProof]), S.data.drivers.map(d => [d.id, d.active, Math.floor((d.lastSeen || 0) / 60000)]), (S.data.activity[0] || {}).id, S.data.parcels.length, S.data.unread]);
    if (S.skel) { S.skel = false; VIEWS[S.route].mount(); }
    if (sig !== S.sig || manual || S.skel === false && !S.sig) { S.sig = sig; drawNav(); VIEWS[S.route].update(); }
    refreshDrawer(); if (manual) toast('Refreshed', 'ok', 1400);
  } catch (e) { if (e.status !== 401) { tick(); if (manual) toast('Could not refresh: ' + e.message, 'err'); } }
}
function connect() { if (S.es) S.es.close(); S.es = new EventSource('/api/admin/stream?token=' + localStorage.getItem(KEY)); S.es.onmessage = () => { clearTimeout(S.t); S.t = setTimeout(load, 250); }; }
function tick() { const c = $('#live'); if (!S.lastOk) return; const a = Math.round((Date.now() - S.lastOk) / 1000); c.textContent = (a > 30 ? 'Stale · ' : 'Live · ') + 'updated ' + a + 's ago'; c.className = 'chip ' + (a > 30 ? 'bad' : 'live'); }
setInterval(tick, 1000); setInterval(() => { if (!$('#app').classList.contains('hide')) load(); }, 10000);

// ---------- navigation ----------
function drawNav() {
  const late = S.data ? S.data.parcels.filter(p => p.delayed).length : 0, failedN = S.data ? S.data.parcels.filter(p => p.status === 'failed').length : 0;
  fill($('#nav'), ROUTES.filter(r => allowed(r[0])).map(([k, l, i]) => h('button', { class: S.route === k ? 'on' : '', onclick: () => { location.hash = '#/' + k; } }, icon(i, 19), l, k === 'parcels' && late ? h('span', { class: 'cnt', title: 'Delayed parcels' }, late) : null, k === 'pickups' && S.data && S.data.pickupsOpen ? h('span', { class: 'cnt', title: 'Pickups waiting for confirmation' }, S.data.pickupsOpen) : null, k === 'international' && S.data && S.data.intlHold ? h('span', { class: 'cnt bad', title: 'Shipments held by customs' }, S.data.intlHold) : null, k === 'failed' && failedN ? h('span', { class: 'cnt bad', title: 'Failed deliveries' }, failedN) : null, k === 'notifications' && S.data && S.data.unread ? h('span', { class: 'cnt', title: 'Unread notifications' }, S.data.unread > 99 ? '99+' : S.data.unread) : null)));
}
function route() {
  const r = (location.hash.replace(/^#\//, '') || 'dashboard'); S.route = VIEWS[r] && allowed(r) ? r : (ROUTES.find(x => allowed(x[0])) || ['dashboard'])[0]; S.sig = null; drawNav(); document.body.classList.remove('navopen'); S.skel = !S.data; if (S.skel) fill($('#main'), skeleton()); else VIEWS[S.route].mount(); if (S.data) VIEWS[S.route].update(); if ((S.route === 'parcels' && S.f.all) || (S.route === 'failed' && S.ff.all)) load();
}
window.addEventListener('hashchange', route);
const head = (title, sub, ...right) => h('div', { class: 'pagehead' }, h('div', {}, h('h2', {}, title), h('p', {}, sub)), h('span', { class: 'sp' }), right);
const card = (title, ic, ...body) => h('div', { class: 'card' }, title ? h('h3', { class: 't' }, ic ? icon(ic, 18) : null, title) : null, body);
const empty = (ic, t, s) => h('div', { class: 'empty' }, icon(ic, 34), h('b', {}, t), s || '');
// Note for staff: booked parcels join the Parcels list only after the driver marks the pickup as collected.
const goParcels = (status) => { S.f.status = status || ''; S.f.q = ''; S.f.driver = ''; S.f.delayed = false; location.hash = '#/parcels'; if (S.route === 'parcels') { VIEWS.parcels.mount(); VIEWS.parcels.update(); } };
const sampleTag = p => (p.isSample ? h('span', { class: 'tag sample' }, 'SAMPLE') : null);
function strip(list) { return h('div', { class: 'strip' }, list.length ? list.map(p => h('button', { class: `sd ${p.status}` + (isFinal(p) ? ' fill' : '') + (p.delayed ? ' late' : ''), title: `${p.trackingNumber} · ${p.recipient} · ${LABEL[p.status]}`, 'aria-label': p.trackingNumber + ' ' + LABEL[p.status], onclick: () => openParcel(p.id) })) : h('span', { class: 'muted small' }, 'No stops')); }

const esc = v => String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const svgBox = (html, cls) => { const d = h('div', { class: cls || '' }); d.innerHTML = html; return d; };
function stops(list) {
  return h('div', { class: 'stops' }, list.length ? list.map(p => h('button', { class: `stopc ${p.status}` + (p.delayed ? ' late' : ''), title: `${p.trackingNumber} · ${p.recipient} · ${LABEL[p.status]}`, 'aria-label': p.trackingNumber + ' ' + LABEL[p.status], onclick: () => openParcel(p.id) },
    h('span', { class: 'sc-top' }, h('b', { class: 'mono' }, p.trackingNumber.replace(/^SR-/, '')), p.delayed ? h('span', { class: 'sc-late' }, 'LATE') : null),
    h('span', { class: 'sc-name' }, p.recipient), h('span', { class: 'sc-meta' }, icon('clock', 12), p.due || 'Any time'), h('span', { class: 'sc-pill' }, LABEL[p.status]))) : h('span', { class: 'muted small' }, 'No stops'));
}
const STATUS_ORDER = ['delivered', 'out_for_delivery', 'picked_up', 'assigned', 'imported', 'failed'];
function donut(P) {
  const R = 54, C = 2 * Math.PI * R, total = P.length || 1; let off = 0, arcs = '';
  for (const st of STATUS_ORDER) { const n = P.filter(p => p.status === st).length; if (!n) continue; const len = C * n / total; arcs += `<circle cx="70" cy="70" r="${R}" fill="none" stroke-width="16" style="stroke:var(--${st})" stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" transform="rotate(-90 70 70)"><title>${esc(LABEL[st])}: ${n}</title></circle>`; off += len; }
  const done = P.filter(p => p.status === 'delivered').length, pct = P.length ? Math.round(done * 100 / P.length) : 0;
  const svg = `<svg viewBox="0 0 140 140" width="150" height="150" role="img" aria-label="Status mix: ${pct}% delivered"><circle cx="70" cy="70" r="${R}" fill="none" stroke-width="16" stroke="#e8edf5"/>${arcs}<text x="70" y="68" text-anchor="middle" class="dn-v">${pct}%</text><text x="70" y="86" text-anchor="middle" class="dn-l">delivered</text></svg>`;
  return h('div', { class: 'donut' }, svgBox(svg), h('div', { class: 'legend v' }, STATUS_ORDER.map(st => h('span', {}, h('i', { style: `background:var(--${st})` }), LABEL[st], h('b', {}, P.filter(p => p.status === st).length)))));
}
function perDriver(P, D) {
  const rows = D.map(d => ({ n: d.name, list: P.filter(p => p.driverId === d.id) })).filter(r => r.list.length || true), mx = Math.max(1, ...rows.map(r => r.list.length));
  return h('div', { class: 'dbars' }, rows.length ? rows.map(r => { const c = st => r.list.filter(p => p.status === st).length, open = r.list.length - c('delivered') - c('failed') - c('out_for_delivery'); const w = n => (n * 100 / mx).toFixed(1);
    return h('div', { class: 'dbar' }, h('span', { class: 'dn' }, r.n), h('div', { class: 'dt', title: `${c('delivered')} delivered · ${c('out_for_delivery')} out · ${c('failed')} failed · ${open} waiting` }, h('i', { style: `width:${w(c('delivered'))}%;background:var(--delivered)` }), h('i', { style: `width:${w(c('out_for_delivery'))}%;background:var(--out_for_delivery)` }), h('i', { style: `width:${w(open)}%;background:var(--assigned)` }), h('i', { style: `width:${w(c('failed'))}%;background:var(--failed)` })), h('b', {}, r.list.length)); }) : h('p', { class: 'muted small' }, 'No drivers yet'),
  h('div', { class: 'legend' }, [['Delivered', 'delivered'], ['Out for delivery', 'out_for_delivery'], ['Waiting', 'assigned'], ['Failed', 'failed']].map(([l, c]) => h('span', {}, h('i', { style: `background:var(--${c})` }), l))));
}
function trendChart(T) {
  if (!T.length) return h('p', { class: 'muted small' }, 'No data yet');
  const W = 560, H = 190, pl = 30, pb = 26, pt = 12, bw = Math.min(80, (W - pl) / T.length), mx = Math.max(1, ...T.map(t => Math.max(t.delivered, t.failed)));
  let g = '', pts = [];
  [0, .5, 1].forEach(f => { const y = pt + (H - pt - pb) * (1 - f); g += `<line x1="${pl}" x2="${W}" y1="${y}" y2="${y}" stroke="#e8edf5"/><text x="${pl - 6}" y="${y + 4}" text-anchor="end" class="ax">${Math.round(mx * f)}</text>`; });
  T.forEach((t, i) => { const x0 = pl + i * bw + bw * .18, w = bw * .3, hh = v => (H - pt - pb) * v / mx;
    g += `<rect x="${x0}" y="${H - pb - hh(t.delivered)}" width="${w}" height="${hh(t.delivered)}" rx="4" fill="var(--delivered)"><title>${esc(t.date)}: ${t.delivered} delivered</title></rect><rect x="${x0 + w + 3}" y="${H - pb - hh(t.failed)}" width="${w}" height="${hh(t.failed)}" rx="4" fill="var(--failed)"><title>${esc(t.date)}: ${t.failed} failed</title></rect><text x="${pl + i * bw + bw / 2}" y="${H - 8}" text-anchor="middle" class="ax">${esc(t.date.slice(5))}</text>`;
    if (t.onTimeRate != null) pts.push([pl + i * bw + bw / 2, pt + (H - pt - pb) * (1 - t.onTimeRate / 100), t.onTimeRate, t.date]); });
  const line = pts.length > 1 ? `<polyline fill="none" stroke="var(--orange)" stroke-width="2.5" points="${pts.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ')}"/>` : '';
  const dots = pts.map(p => `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="4" fill="#fff" stroke="var(--orange)" stroke-width="2.5"><title>${esc(p[3])}: ${p[2]}% on time</title></circle>`).join('');
  return h('div', {}, svgBox(`<svg viewBox="0 0 ${W} ${H}" class="trend" role="img" aria-label="Last 7 days deliveries and on-time rate">${g}${line}${dots}</svg>`), h('div', { class: 'legend' }, [['Delivered', 'var(--delivered)'], ['Failed', 'var(--failed)'], ['On-time % (line)', 'var(--orange)']].map(([l, c]) => h('span', {}, h('i', { style: `background:${c}` }), l))));
}

// ---------- dashboard ----------
const dash = {
  mount() {
    fill($('#main'), head('Dashboard', 'Live overview of deliveries for the selected date'), h('div', { id: 'hint' }), h('div', { class: 'kpis', id: 'kpis' }), h('div', { class: 'pipe', id: 'pipe' }),
      h('div', { class: 'grid2 analytics' }, card('Shipment status mix', 'chart', h('div', { id: 'mix' })), card('Load per driver', 'users', h('div', { id: 'perdrv' }))),
      h('div', { class: 'grid3' }, card('Driver routes and delivery stops', 'route', h('div', { class: 'lanes', id: 'lanes' })),
        h('div', { class: 'lanes' }, card('Live activity', 'bell', h('div', { class: 'feed', id: 'feed' })), card('Deliveries by hour', 'chart', h('div', { id: 'hours' })))));
  },
  update() {
    const P = S.data.parcels, n = s => P.filter(p => p.status === s).length;
    const K = [['total', 'Total parcels', P.length, 'package', ''], ['imported', 'Pending (open)', P.filter(p => !isFinal(p)).length, 'clock', 'open'], ['assigned', 'Assigned', n('assigned') + n('picked_up'), 'user', 'assigned_all'], ['out_for_delivery', 'Out for delivery', n('out_for_delivery'), 'truck', 'out_for_delivery'],
      ['delivered', 'Delivered', n('delivered'), 'check', 'delivered'], ['failed', 'Failed', n('failed'), 'alert', 'failed'], ['late', 'Delayed', P.filter(p => p.delayed).length, 'clock', 'delayed']];
    const kp = $('#kpis'); if (kp.children.length !== K.length) fill(kp, K.map(([c, l, , i, f]) => h('button', { class: 'kpi ' + c, onclick: () => (f === 'delayed' ? (S.f.delayed = true, goParcels('')) : goParcels(f)) }, h('span', { class: 'ki' }, icon(i, 22)), h('span', {}, h('b', { 'data-v': 0 }, 0), h('span', { class: 'l' }, l)))));
    $$('.kpi b', kp).forEach((b, i) => countUp(b, K[i][2]));
    fill($('#pipe'), ORDER.concat('failed').map(s => h('button', { class: 'pstep ' + s, onclick: () => goParcels(s) }, h('b', {}, n(s)), h('span', {}, LABEL[s]))));
    fill($('#mix'), P.length ? donut(P) : empty('chart', 'No shipments for this date')); fill($('#perdrv'), perDriver(P, S.data.drivers.filter(d => d.active)));
    const lanes = [], act = S.data.drivers.filter(d => d.active);
    for (const d of act) {
      const mine = P.filter(p => p.driverId === d.id); const done = mine.filter(isFinal).length, next = mine.filter(p => !isFinal(p))[0], age = d.lastSeen ? Date.now() - d.lastSeen : null;
      lanes.push(h('div', { class: 'lane' }, h('div', { class: 'lane-h' }, h('div', { class: 'avatar' }, initials(d.name)), h('div', { style: 'flex:1' }, h('b', {}, d.name), h('span', { class: 'seen' }, h('span', { class: 'dot ' + (age != null && age < 300000 ? 'on' : age != null && age < 1800000 ? 'mid' : '') }), d.lastSeen ? 'Seen ' + ago(d.lastSeen) : 'Not seen yet')), h('b', {}, `${done}/${mine.length}`)),
        stops(mine), h('div', { class: 'progress' }, h('i', { style: `width:${mine.length ? done * 100 / mine.length : 0}%` })),
        h('div', { class: 'nextline' }, next ? ['Next: ', h('b', {}, next.recipient), ` · ${next.trackingNumber}` + (next.due ? ' · due ' + next.due : '')] : mine.length ? 'All stops completed' : 'No parcels assigned')));
    }
    const un = P.filter(p => !p.driverId && !isFinal(p));
    if (un.length) lanes.push(h('div', { class: 'lane' }, h('div', { class: 'lane-h' }, h('div', { class: 'avatar', style: 'background:var(--warn)' }, '?'), h('div', { style: 'flex:1' }, h('b', {}, 'Unassigned'), h('span', { class: 'seen' }, un.length + ' parcel(s) waiting for a driver')), h('button', { class: 'btn sm', onclick: () => goParcels('imported') }, 'Assign')), stops(un)));
    fill($('#lanes'), lanes.length ? lanes : empty('package', 'No parcels for this date', 'Import a manifest to get started.'));
    const ad = S.data.anyDates;
    fill($('#hint'), (!S.data.parcels.length && ad && ad.count) ? h('div', { class: 'notice warn', role: 'status', style: 'display:flex;gap:12px;align-items:center;flex-wrap:wrap;padding:12px 16px;border-radius:12px;background:#fff7e0;border:1px solid #f5a623;color:#0a2342;margin-bottom:14px' }, h('b', {}, 'No parcels on ' + S.data.date + '.'), h('span', {}, ad.count + ' parcels exist on other dates (latest ' + ad.latest + ').'), h('button', { class: 'btn teal sm', onclick: () => { $('#date').value = ad.latest; load(true); } }, 'Show ' + ad.latest), h('button', { class: 'btn sm', onclick: () => { location.hash = '#/import'; } }, 'Import a manifest or load sample data')) : '');
    fill($('#feed'), S.data.activity.length ? S.data.activity.slice(0, 12).map(a => {
      const label = a.kind === 'note' ? 'Driver note' : a.kind === 'import' ? 'Imported' : a.kind === 'assign' ? 'Assigned' : a.kind === 'retry' ? 'Retry scheduled' : LABEL[a.status] || a.kind, c = !a.applied ? 'warn' : a.status || 'imported';
      return h('div', { class: 'fi', onclick: () => openParcel(a.parcelId), style: `--c:var(--${c === 'warn' ? 'warn' : c});--c-bg:var(--${c === 'warn' ? 'warn-bg' : c + '-bg'})` }, h('span', { class: 'fic' }, icon(a.kind === 'note' ? 'note' : SICON[a.status] || 'list', 16)),
        h('div', { style: 'flex:1;min-width:0' }, h('b', {}, a.trackingNumber), ' ' + (a.applied ? label : 'Ignored late update'), h('small', {}, [ago(a.receivedAt), a.actor ? ' · ' + a.actor : '', a.note ? ' · ' + a.note : ''])));
    }) : empty('bell', 'No activity yet'));
    loadHours();
  }
};
async function loadHours() {
  try { const r = await api(`/api/admin/report?date=${$('#date').value}&scope=${S.scope}`); S.report = r; const hrs = Object.keys(r.byHour).sort(), mx = Math.max(1, ...hrs.map(k => r.byHour[k].delivered + r.byHour[k].failed)), box = $('#hours'); if (!box) return;
    fill(box, hrs.length ? h('div', { class: 'hours' }, hrs.map(k => h('div', { title: `${k}:00 · ${r.byHour[k].delivered} delivered, ${r.byHour[k].failed} failed` }, h('i', { class: r.byHour[k].failed && !r.byHour[k].delivered ? 'f' : '', style: `height:${(r.byHour[k].delivered + r.byHour[k].failed) * 100 / mx}%` }), k + 'h'))) : empty('chart', 'No completed deliveries yet')); } catch { /* chart is optional */ }
}

// ---------- parcels ----------
let pv = {};
const prio = p => (p.priority === 'express' ? h('span', { class: 'badge express' }, icon('bolt', 12), 'Express') : h('span', { class: 'muted small' }, 'Standard'));
function skeleton() { return h('div', { class: 'skel-wrap', 'aria-busy': 'true', 'aria-label': 'Loading' }, h('div', { class: 'skel sk-title' }), h('div', { class: 'kpis' }, [1, 2, 3, 4, 5, 6].map(() => h('div', { class: 'skel sk-kpi' }))), h('div', { class: 'skel sk-block' }), h('div', { class: 'skel sk-block' })); }
let fv = {};
const failedView = {
  mount() {
    fv = {}; fv.all = h('input', { type: 'checkbox', onchange: e => { S.ff.all = e.target.checked; load(); } }); fv.all.checked = S.ff.all;
    fv.kpis = h('div', { class: 'kpis' }); fv.why = h('div'); fv.table = h('div', { class: 'tablewrap' });
    fill($('#main'), head('Failed deliveries', 'Missed deliveries that need follow-up. Open a parcel to see its full attempt history, notes and proof.', h('label', { class: 'chk' }, fv.all, 'All dates')), fv.kpis,
      h('div', { class: 'grid2 mt' }, card('Why deliveries failed', 'alert', fv.why), card('Follow-up', 'rot', h('p', { class: 'muted' }, 'Retry sends the parcel back to the same driver (or pick another driver in the parcel drawer). The customer gets a new notification once, for the new attempt.'))), h('div', { class: 'mt' }), fv.table);
  },
  update() {
    const P = S.data.parcels, F = P.filter(p => p.status === 'failed'), inRe = P.filter(p => p.attempt > 1 && !isFinal(p)), rec = P.filter(p => p.attempt > 1 && p.status === 'delivered'), del = P.filter(p => p.status === 'delivered').length;
    fill(fv.kpis, [['failed', 'Failed now', F.length, 'alert'], ['out_for_delivery', 'Re-delivery in progress', inRe.length, 'rot'], ['delivered', 'Recovered after retry', rec.length, 'check'], ['total', 'Failure rate', del + F.length ? Math.round(F.length * 100 / (del + F.length)) + '%' : '-', 'chart']].map(([cl, l, v, i]) => h('div', { class: 'kpi ' + cl, style: cl === 'failed' ? '--c:var(--failed);--cb:var(--failed-bg)' : cl === 'delivered' ? '--c:var(--delivered);--cb:var(--delivered-bg)' : cl === 'out_for_delivery' ? '--c:var(--out_for_delivery);--cb:var(--out_for_delivery-bg)' : '' }, h('span', { class: 'ki' }, icon(i, 22)), h('span', {}, h('b', {}, v), h('span', { class: 'l' }, l)))));
    const rs = {}; F.forEach(p => { const k = p.failureReason || 'No reason recorded'; rs[k] = (rs[k] || 0) + 1; }); const mx = Math.max(1, ...Object.values(rs));
    fill(fv.why, Object.keys(rs).length ? Object.entries(rs).sort((a, b) => b[1] - a[1]).map(([k, n]) => h('div', { class: 'dbar', style: 'grid-template-columns:150px 1fr 28px' }, h('span', { class: 'dn' }, k), h('div', { class: 'dt' }, h('i', { style: `width:${n * 100 / mx}%;background:var(--failed)` })), h('b', {}, n))) : h('p', { class: 'muted' }, 'No failed deliveries. Nice work.'));
    const retry = async p => { try { await api(`/api/admin/parcels/${p.id}/retry`, { method: 'POST', body: { driverId: p.driverId } }); toast('Retry scheduled', 'ok'); load(); } catch (e) { toast(e.message, 'err'); } };
    fill(fv.table, F.length ? h('table', {}, h('thead', {}, h('tr', {}, ['Tracking number', 'Recipient', 'Reason', 'Driver note', 'Attempt', 'Driver', 'Failed at', 'Proof', ''].map(x => h('th', {}, x)))),
      h('tbody', {}, F.map(p => h('tr', { class: 'click failrow', onclick: () => openParcel(p.id) }, h('td', {}, h('b', { class: 'mono' }, p.trackingNumber), sampleTag(p), h('span', { class: 'meta' }, p.shop)),
        h('td', {}, p.recipient, p.phone ? h('a', { class: 'meta', href: 'tel:' + p.phone, onclick: e => e.stopPropagation() }, p.phone) : null), h('td', {}, h('span', { class: 'badge failed' }, p.failureReason || 'Not recorded')), h('td', { style: 'max-width:240px;white-space:normal' }, p.note || h('span', { class: 'muted' }, '-')),
        h('td', {}, 'Attempt ' + p.attempt), h('td', {}, p.driverName || '-'), h('td', {}, dt(p.statusAt)), h('td', {}, p.hasProof ? h('span', { class: 'badge delivered' }, 'Photo saved') : h('span', { class: 'muted small' }, 'No photo')),
        h('td', { onclick: e => e.stopPropagation() }, h('button', { class: 'btn sm', onclick: () => retry(p) }, icon('rot', 14), 'Retry')))))) : empty('check', 'No failed deliveries', 'Failed parcels appear here with the reason, notes and proof photo.'));
  }
};
const parcelsView = {
  mount() {
    const f = S.f; pv = {};
    pv.q = h('input', { type: 'search', placeholder: 'Search tracking number, recipient, shop, address…', value: f.q, oninput: e => { f.q = e.target.value; parcelsView.update(); } });
    pv.status = h('select', { 'aria-label': 'Status', onchange: e => { f.status = e.target.value; parcelsView.update(); } }, [['', 'All statuses'], ['open', 'Pending (open)'], ['imported', LABEL.imported], ['assigned', LABEL.assigned], ['assigned_all', 'Assigned incl. picked up'], ['proof', 'Delivered with proof photo'], ['noproof', 'Delivered, no proof photo'], ['picked_up', LABEL.picked_up], ['out_for_delivery', LABEL.out_for_delivery], ['delivered', LABEL.delivered], ['failed', LABEL.failed]].map(([v, l]) => h('option', { value: v }, l)));
    pv.driver = h('select', { 'aria-label': 'Driver', onchange: e => { f.driver = e.target.value; parcelsView.update(); } });
    pv.delayed = h('input', { type: 'checkbox', onchange: e => { f.delayed = e.target.checked; parcelsView.update(); } });
    pv.all = h('input', { type: 'checkbox', onchange: e => { f.all = e.target.checked; load(); } });
    pv.status.value = f.status; pv.delayed.checked = f.delayed; pv.all.checked = f.all;
    pv.bulk = h('div', { class: 'hide' }); pv.wait = h('div'); pv.table = h('div', { class: 'tablewrap' });
    fill($('#main'), head('Parcel management', 'Search, filter, assign drivers and open any parcel for full details. New customer bookings are listed first as awaiting pickup, and join the main list after the driver collects them.'), h('div', { class: 'toolbar' }, h('div', { class: 'searchbox' }, icon('search', 17), pv.q), pv.status, pv.driver, h('label', { class: 'chk' }, pv.delayed, 'Delayed only'), h('label', { class: 'chk' }, pv.all, 'All dates')), pv.wait, pv.bulk, pv.table);
  },
  update() {
    const aw = (S.data.awaiting || []);
    fill(pv.wait, aw.length ? h('div', { class: 'card mt', style: 'padding:0;overflow:hidden' }, h('div', { style: 'padding:12px 16px;display:flex;align-items:center;gap:10px;background:var(--warn-bg,#FFF4E0)' }, icon('clock', 18), h('b', { style: 'flex:1' }, `New bookings awaiting pickup (${aw.length})`), h('a', { class: 'btn ghost sm', href: '#/pickups' }, 'Open Pickups')),
      h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Tracking', 'Sender', 'Recipient', 'Booked', 'Pickup', 'Driver', 'Status'].map(x => h('th', {}, x)))), h('tbody', {}, aw.map(a => h('tr', { class: 'clickrow', onclick: () => { location.hash = '#/pickups'; } }, h('td', {}, h('b', { class: 'mono' }, a.trackingNumber)), h('td', {}, a.sender || '-'), h('td', {}, a.recipient), h('td', {}, dshort(a.bookedAt)), h('td', {}, a.pickupDate + ' · ' + a.slot), h('td', {}, a.driver || h('span', { class: 'muted' }, 'Not assigned')), h('td', {}, h('span', { class: 'badge assigned' }, a.pickupLabel)))))))) : null);
    const f = S.f, P = S.data.parcels, D = S.data.drivers.filter(d => d.active);
    const cur = pv.driver.value || f.driver; fill(pv.driver, h('option', { value: '' }, 'All drivers'), h('option', { value: 'none' }, 'Unassigned'), D.map(d => h('option', { value: d.id }, d.name))); pv.driver.value = cur;
    const q = f.q.trim().toLowerCase();
    const vis = P.filter(p => {
      if (f.status === 'proof' ? !(p.status === 'delivered' && p.hasProof) : f.status === 'noproof' ? !(p.status === 'delivered' && !p.hasProof) : f.status === 'open' ? isFinal(p) : f.status === 'assigned_all' ? !['assigned', 'picked_up'].includes(p.status) : f.status && p.status !== f.status) return false;
      if (f.driver === 'none' ? p.driverId : f.driver && String(p.driverId) !== f.driver) return false; if (f.delayed && !p.delayed) return false;
      return !q || [p.trackingNumber, p.recipient, p.shop, p.address, p.phone, p.driverName, p.orderRef].some(v => (v || '').toLowerCase().includes(q));
    });
    if (S.sort.k) { const K = { tracking: p => p.trackingNumber, recipient: p => p.recipient.toLowerCase(), shop: p => p.shop.toLowerCase(), driver: p => (p.driverName || '~').toLowerCase(), status: p => p.status, proof: p => (p.hasProof ? 0 : 1), priority: p => (p.priority === 'express' ? 0 : 1), due: p => p.due || '99:99', created: p => p.createdAt || 0, updated: p => p.statusAt || 0 }[S.sort.k]; vis.sort((a, b) => (K(a) > K(b) ? 1 : K(a) < K(b) ? -1 : 0) * S.sort.dir); }
    for (const id of [...S.sel]) if (!P.some(p => p.id === id && !(p.status === 'delivered'))) S.sel.delete(id);
    const all = vis.length && vis.every(p => S.sel.has(p.id));
    fill(pv.table, vis.length ? h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, h('input', { type: 'checkbox', checked: all, 'aria-label': 'Select all', onchange: e => { vis.forEach(p => e.target.checked ? S.sel.add(p.id) : S.sel.delete(p.id)); parcelsView.update(); } })), [['Tracking number', 'tracking'], ['Recipient', 'recipient'], ['Shop', 'shop'], ['Driver', 'driver'], ['Status', 'status'], ['Proof', 'proof'], ['Priority', 'priority'], ['Due', 'due'], ['Created', 'created'], ['Updated', 'updated']].map(([x, k]) => h('th', { class: 'sortable' + (S.sort.k === k ? ' on' : ''), 'aria-sort': S.sort.k === k ? (S.sort.dir > 0 ? 'ascending' : 'descending') : 'none', onclick: () => { S.sort = { k, dir: S.sort.k === k ? -S.sort.dir : 1 }; parcelsView.update(); } }, x, S.sort.k === k ? (S.sort.dir > 0 ? ' ▲' : ' ▼') : '')))),
      h('tbody', {}, vis.map(p => h('tr', { class: 'click', onclick: () => openParcel(p.id) },
        h('td', { onclick: e => e.stopPropagation() }, h('input', { type: 'checkbox', checked: S.sel.has(p.id), disabled: p.status === 'delivered', 'aria-label': 'Select ' + p.trackingNumber, onchange: e => { e.target.checked ? S.sel.add(p.id) : S.sel.delete(p.id); drawBulk(); } })),
        h('td', {}, h('b', { class: 'mono' }, p.trackingNumber), sampleTag(p), h('span', { class: 'meta' }, p.orderRef || '')), h('td', {}, p.recipient, h('span', { class: 'meta' }, p.address)), h('td', {}, p.shop),
        h('td', {}, p.driverName || h('span', { class: 'muted' }, 'Unassigned')), h('td', {}, badge(p.status), p.attempt > 1 ? h('span', { class: 'tag', style: 'background:var(--warn-bg);color:var(--warn)' }, 'ATTEMPT ' + p.attempt) : null, p.delayed ? h('span', { class: 'badge delay', style: 'margin-left:6px' }, 'Delayed') : null),
        h('td', {}, p.status === 'delivered' ? (p.hasProof ? h('button', { class: 'btn ghost sm', title: 'View proof photo', 'aria-label': 'View proof photo for ' + p.trackingNumber, onclick: e => { e.stopPropagation(); openParcel(p.id); } }, icon('camera', 15), 'Photo') : h('span', { class: 'muted small' }, 'No photo')) : h('span', { class: 'muted' }, '-')),
        h('td', {}, prio(p)), h('td', {}, p.due || '-'), h('td', {}, p.createdAt ? dt(p.createdAt) : '-'), h('td', {}, p.statusAt ? dt(p.statusAt) : '-'))))) : empty('search', P.length ? 'No parcels match these filters' : 'No parcels for this date', P.length ? 'Try clearing the search or filters.' : 'Import a manifest to create parcels.'));
    drawBulk();
  }
};
function drawBulk() {
  const n = S.sel.size, D = S.data.drivers.filter(d => d.active); pv.bulk.classList.toggle('hide', !n); if (!n) return;
  const sel = h('select', { 'aria-label': 'Driver for selected parcels' }, D.map(d => h('option', { value: d.id }, d.name)));
  const run = async body => { try { const r = await api('/api/admin/bulk-assign', { method: 'POST', body: { ids: [...S.sel], ...body } }); const ok = r.results.filter(x => x.ok).length, bad = r.results.filter(x => !x.ok); toast(`${ok} parcel(s) assigned` + (bad.length ? `, ${bad.length} skipped: ${bad[0].error}` : ''), bad.length ? '' : 'ok'); S.sel.clear(); load(); } catch (e) { toast(e.message, 'err'); } };
  fill(pv.bulk, h('b', {}, n + ' selected'), h('span', { class: 'sp' }), sel, h('button', { class: 'btn teal sm', onclick: () => run({ driverId: sel.value }) }, 'Assign to driver'), h('button', { class: 'btn teal sm', onclick: () => run({ auto: true }) }, 'Auto-balance'), h('button', { class: 'btn ghost sm', style: 'color:#fff;border-color:rgba(255,255,255,.4)', onclick: () => { S.sel.clear(); parcelsView.update(); } }, 'Clear'));
  pv.bulk.className = 'bulkbar';
}

// ---------- parcel drawer ----------
function openParcel(id) { S.layerId = id; renderDrawer(true); }
async function refreshDrawer() { if (S.layerId && S.layer && S.layer.isConnected && !(document.activeElement && S.layer.contains(document.activeElement) && /SELECT|INPUT/.test(document.activeElement.tagName))) renderDrawer(false); }
async function renderDrawer(first) {
  let d; try { d = await api('/api/admin/parcels/' + S.layerId); } catch (e) { if (first) toast(e.message, 'err'); return; }
  if (!S.layer || !S.layer.isConnected) { S.layer = openLayer('right', [], () => { S.layerId = null; S.layer = null; }); } const panel = S.layer.firstChild, top = panel.scrollTop;
  const p = d.parcel, link = location.origin + '/t/' + p.token, drivers = S.data.drivers.filter(x => x.active);
  const sel = h('select', { 'aria-label': 'Driver' }, drivers.map(x => h('option', { value: x.id, selected: x.id === p.driverId }, x.name)));
  const act = async (path, label) => { try { await api(`/api/admin/parcels/${p.id}/${path}`, { method: 'POST', body: { driverId: sel.value } }); toast(label, 'ok'); load(); renderDrawer(false); } catch (e) { toast(e.message, 'err'); } };
  const evLabel = e => (!e.applied ? 'Ignored: ' + (LABEL[e.status] || e.kind) : e.kind === 'note' ? 'Driver note' : e.kind === 'import' ? 'Manifest Imported' : e.kind === 'assign' ? 'Assigned to Driver' : e.kind === 'retry' ? `Retry scheduled (attempt ${e.attempt})` : LABEL[e.status]);
  const imgs = d.proofs.map(pr => { const im = h('img', { class: 'proof', alt: 'Proof of delivery photo' }), k = pr.id; (S.photos[k] ? Promise.resolve(S.photos[k]) : fetch('/api/admin/proofs/' + k, { headers: { Authorization: 'Bearer ' + localStorage.getItem(KEY) } }).then(r => r.blob()).then(b => (S.photos[k] = URL.createObjectURL(b)))).then(u => { im.src = u; im.onclick = () => window.open(u, '_blank'); }).catch(() => im.remove()); return im; });
  fill(panel, h('div', { class: 'panel-h' }, h('div', { style: 'flex:1;min-width:0' }, h('h2', { class: 'mono' }, p.trackingNumber, sampleTag(p)), h('div', { class: 'muted' }, p.recipient + ' · ' + p.shop)), h('button', { class: 'iconbtn dark', 'aria-label': 'Close', onclick: () => S.layer.close() }, icon('x'))),
    h('div', { class: 'row' }, badge(p.status), p.priority === 'express' ? prio(p) : null, p.attempt > 1 ? h('span', { class: 'badge delay' }, 'Attempt ' + p.attempt) : null, p.delayed ? h('span', { class: 'badge delay' }, 'Delayed') : null, h('span', { class: 'muted small' }, 'since ' + dt(p.statusAt))),
    h('div', { class: 'row mt' }, h('button', { class: 'btn ghost sm', onclick: () => copyText(link) }, icon('copy', 15), 'Copy tracking link'), h('a', { class: 'btn ghost sm', href: link, target: '_blank', rel: 'noopener' }, icon('ext', 15), 'Open customer page'), h('button', { class: 'btn ghost sm', onclick: () => copyText(p.trackingNumber) }, 'Copy number')),
    p.status === 'delivered' ? null : [h('h4', {}, p.status === 'imported' ? 'Assign to a driver' : p.status === 'failed' ? 'Retry or reassign' : 'Reassign driver'), h('div', { class: 'linkrow' }, sel,
      p.status === 'failed' ? h('button', { class: 'btn', onclick: () => act('retry', 'Retry scheduled') }, icon('rot', 16), 'Retry delivery') : h('button', { class: 'btn', onclick: () => act('assign', 'Driver assigned') }, p.status === 'imported' ? 'Assign' : 'Reassign'))],
    (p.status === 'failed' || p.status === 'delivered') ? [h('div', { class: 'proofbox ' + p.status }, h('h4', {}, p.status === 'failed' ? 'Failure details' : 'Delivery details'), h('dl', { class: 'info' }, p.status === 'failed' ? [h('dt', {}, 'Reason'), h('dd', {}, p.failureReason || '-')] : null, h('dt', {}, 'Driver note'), h('dd', {}, p.note || '-'), h('dt', {}, 'Time'), h('dd', {}, dt(p.statusAt)), p.status === 'delivered' && !d.proofs.length ? [h('dt', {}, 'Proof'), h('dd', { style: 'color:var(--warn)' }, 'No proof photo attached')] : null, p.status === 'delivered' ? [h('dt', {}, 'Customer rating'), h('dd', {}, p.rating ? '★'.repeat(p.rating) + '☆'.repeat(5 - p.rating) + (p.ratingComment ? '  "' + p.ratingComment + '"' : '') : 'Not rated yet')] : null), h('div', { class: 'plabel' }, 'Proof of delivery'), imgs.length ? h('div', { class: 'proofs' }, imgs) : h('p', { class: 'muted small' }, 'No proof photo attached'))] : null,
    h('h4', {}, 'Parcel'), h('dl', { class: 'info' }, [['Order ref', p.orderRef || '-'], ['Description', p.description || '-'], ['Weight', p.weightKg ? p.weightKg + ' kg' : '-'], ['Address', p.address], ['Phone', p.phone ? h('a', { href: 'tel:' + p.phone }, p.phone) : '-'], ['Email', p.email || '-'], ['Delivery date', p.date], ['Time window', p.due || 'Any time'], ['Driver', p.driverName || 'Unassigned']].map(r => [h('dt', {}, r[0]), h('dd', {}, r[1])])),
    h('h4', {}, 'Status history (' + d.events.length + ')'), h('ul', { class: 'tl' }, d.events.map((e, i) => h('li', { class: (!e.applied ? 'warn ignored' : e.kind === 'note' ? 'warn' : e.status || 'imported') + (i === d.events.length - 1 ? ' now' : '') }, evLabel(e), h('small', {}, [dt(e.at), e.actor ? ' · ' + e.actor : '', e.reason ? ' · ' + e.reason : '', e.note ? ' · ' + e.note : '', e.detail ? ' · ' + e.detail : ''])))),
    h('h4', {}, 'Customer notifications (' + d.notifications.length + ')'), d.notifications.length ? h('div', {}, d.notifications.map(n => h('div', { class: 'row small', style: 'padding:6px 0;border-bottom:1px solid var(--line)' }, icon(n.channel === 'sms' ? 'msg' : 'mail', 15), h('span', { style: 'flex:1;min-width:120px' }, n.recipient), badge(n.trigger), h('span', { class: 'badge ' + (n.status === 'sent' ? 'sent' : n.status === 'failed' ? 'failed' : 'queued') }, n.status), h('span', { class: 'muted' }, hm(n.createdAt))))) : h('p', { class: 'muted small' }, 'None yet'));
  panel.scrollTop = top;
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && S.layer) S.layer.close(); });

// ---------- drivers ----------
const driversView = {
  mount() {
    const name = h('input', { placeholder: 'Full name', required: true, maxlength: 60 }), phone = h('input', { placeholder: 'Phone (optional)', inputmode: 'tel' }), pin = h('input', { placeholder: 'PIN, 4 to 8 digits', inputmode: 'numeric', type: 'password', required: true });
    const form = h('form', { onsubmit: async e => { e.preventDefault(); try { await api('/api/admin/drivers', { method: 'POST', body: { name: name.value, phone: phone.value, pin: pin.value } }); name.value = phone.value = pin.value = ''; toast('Driver added', 'ok'); load(); } catch (x) { toast(x.message, 'err'); } } }, name, h('div', { style: 'height:8px' }), phone, h('div', { style: 'height:8px' }), pin, h('button', { class: 'btn block mt' }, icon('plus', 16), 'Add driver'));
    fill($('#main'), head('Drivers', 'Who is on the road, how far along they are, and when they were last online'), h('div', { class: 'grid3' }, h('div', { id: 'dcards', class: 'lanes' }), card('Add a driver', 'user', form, h('p', { class: 'small muted mt' }, 'Drivers sign in on the Driver page with their name and PIN.'))));
  },
  update() {
    const P = S.data.parcels;
    fill($('#dcards'), S.data.drivers.map(d => { const m = P.filter(p => p.driverId === d.id), c = s => m.filter(p => p.status === s).length, age = d.lastSeen ? Date.now() - d.lastSeen : null;
      return h('div', { class: 'card' }, h('div', { class: 'lane-h' }, h('div', { class: 'avatar' }, initials(d.name)), h('div', { style: 'flex:1' }, h('b', {}, d.name), h('span', { class: 'seen' }, h('span', { class: 'dot ' + (age != null && age < 300000 ? 'on' : age != null && age < 1800000 ? 'mid' : '') }), d.lastSeen ? 'Seen ' + ago(d.lastSeen) : 'Not seen yet', d.phone ? ' · ' + d.phone : '')), h('b', {}, m.length + ' stops')),
        strip(m), h('div', { class: 'row small muted' }, h('span', {}, c('assigned') + ' assigned'), h('span', {}, c('picked_up') + ' picked up'), h('span', {}, c('out_for_delivery') + ' out'), h('span', { style: 'color:var(--delivered)' }, c('delivered') + ' delivered'), h('span', { style: 'color:var(--failed)' }, c('failed') + ' failed')));
    }));
  }
};

// ---------- manifest import ----------
async function fileToB64(file) { const b = new Uint8Array(await file.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); }
function showImportResult(box, r) {
  const issues = [...r.errors, ...r.duplicates].sort((a, b) => a.row - b.row), tone = r.imported === 0 && issues.length ? 'err' : issues.length ? 'warn' : '';
  fill(box, h('div', { class: 'result ' + tone }, `${r.imported} of ${r.totalRows} row(s) imported` + (r.duplicates.length ? ` · ${r.duplicates.length} duplicate(s) skipped` : '') + (r.errors.length ? ` · ${r.errors.length} row(s) rejected` : ''),
    r.trackingNumbers.length ? h('div', { class: 'small', style: 'font-weight:400;margin-top:4px' }, 'New: ' + r.trackingNumbers.slice(0, 8).join(', ') + (r.trackingNumbers.length > 8 ? ` and ${r.trackingNumbers.length - 8} more` : '')) : null),
    issues.length ? h('div', { class: 'tablewrap mt' }, h('table', { class: 'issues' }, h('thead', {}, h('tr', {}, ['Row', 'Tracking', 'Problem'].map(x => h('th', {}, x)))), h('tbody', {}, issues.map(i => h('tr', { class: i.type }, h('td', {}, 'Row ' + i.row), h('td', { class: 'mono' }, i.tracking || '-'), h('td', {}, i.message)))))) : null);
}
let iv = {};
const importView = {
  mount() {
    iv = { file: null };
    const shop = h('input', { placeholder: 'e.g. Mugunghwa Mart (used when the file has no shop column)', maxlength: 80 }), fi = h('input', { type: 'file', accept: '.csv,.xlsx', class: 'hide' }), fname = h('div', { class: 'muted small mt' }, 'No file chosen'), res = h('div', {});
    const csv = h('textarea', { rows: 5, class: 'mono small', placeholder: 'tracking_number,shop,recipient,phone,email,address,description,driver,due,date' });
    const setFile = f => { if (!f) return; iv.file = f; fname.textContent = `${f.name} (${(f.size / 1024).toFixed(1)} KB)`; };
    const drop = h('div', { class: 'drop', tabindex: 0, role: 'button', onclick: () => fi.click(), onkeydown: e => { if (e.key === 'Enter') fi.click(); } }, icon('upload', 30), h('b', {}, 'Drop a CSV or Excel file here'), 'or click to choose a file (max 2 MB)');
    fi.onchange = () => setFile(fi.files[0]); ['dragover', 'dragenter'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); })); ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, () => drop.classList.remove('over'))); drop.addEventListener('drop', e => { e.preventDefault(); setFile(e.dataTransfer.files[0]); });
    const go = h('button', { class: 'btn', onclick: async () => {
      if (!iv.file && !csv.value.trim()) return toast('Choose a file or paste CSV text first', 'err'); go.disabled = true; go.textContent = 'Importing…';
      try { const body = iv.file ? { filename: iv.file.name, shop: shop.value, data: await fileToB64(iv.file) } : { filename: 'pasted.csv', shop: shop.value, csv: csv.value }; const r = await api('/api/admin/manifest', { method: 'POST', body }); showImportResult(res, r); toast(`${r.imported} parcel(s) imported`, r.imported ? 'ok' : 'err'); load(); loadManifests(); }
      catch (e) { fill(res, h('div', { class: 'result err' }, e.offline ? 'No connection. Please try again.' : e.message)); } finally { go.disabled = false; go.replaceChildren(icon('check', 16), 'Validate and import'); } } }, icon('check', 16), 'Validate and import');
    // single parcel form
    const F = {}; const fld = (k, ph, o = {}) => (F[k] = h('input', { placeholder: ph, ...o })); const dsel = (F.driver = h('select', {}));
    const sres = h('div', {});
    const single = h('form', { onsubmit: async e => { e.preventDefault(); try { const r = await api('/api/admin/manifest', { method: 'POST', body: { shop: F.shop.value, rows: [{ tracking_number: F.tracking.value, recipient: F.recipient.value, phone: F.phone.value, email: F.email.value, address: F.address.value, description: F.description.value, due: F.due.value, driver: F.driver.value }] } }); showImportResult(sres, r); if (r.imported) { single.reset(); toast('Parcel created', 'ok'); load(); loadManifests(); } } catch (x) { toast(x.message, 'err'); } } },
      h('div', { class: 'field-row' }, fld('tracking', 'Tracking number *', { required: true }), fld('shop', 'Shop *', { required: true })), h('div', { style: 'height:8px' }), h('div', { class: 'field-row' }, fld('recipient', 'Recipient name *', { required: true }), fld('phone', 'Phone', { inputmode: 'tel' }), fld('email', 'Email', { type: 'email' })), h('div', { style: 'height:8px' }),
      fld('address', 'Delivery address *', { required: true }), h('div', { style: 'height:8px' }), h('div', { class: 'field-row' }, fld('description', 'Parcel description'), fld('due', 'Deliver by (HH:MM)'), dsel), h('button', { class: 'btn mt' }, icon('plus', 16), 'Create parcel'), sres);
    iv.dsel = dsel; iv.single = single;
    iv.recent = h('div', { class: 'tablewrap' });
    fill($('#main'), head('Manifest import', 'Upload the daily manifest from a partner shop. Every row is checked before anything is saved.'),
      h('div', { class: 'grid2' }, card('Upload manifest', 'upload', h('label', { class: 'lbl' }, 'Partner shop'), shop, h('div', { style: 'height:12px' }), drop, fi, fname, h('details', { class: 'mt' }, h('summary', { class: 'small muted', style: 'cursor:pointer' }, 'Or paste CSV text'), csv), h('div', { class: 'mt' }, go), res),
        card('File format', 'list', h('p', { class: 'small muted' }, 'First row = column names. Required columns: ', h('code', { class: 'k' }, 'tracking_number'), ' ', h('code', { class: 'k' }, 'recipient'), ' ', h('code', { class: 'k' }, 'address'), ' plus a phone or email, and a shop (column or the field on the left).'),
          h('p', { class: 'small muted mt' }, 'Optional: ', ...['shop', 'order_ref', 'phone', 'email', 'description', 'weight', 'driver', 'due', 'date'].flatMap(c => [h('code', { class: 'k' }, c), ' '])), h('ul', { class: 'small muted' }, h('li', {}, 'Duplicate tracking numbers are rejected, in the file and against parcels already imported.'), h('li', {}, 'If a driver is named, the parcel is assigned straight away; otherwise it waits as "Manifest Imported".'), h('li', {}, 'Delivery time can be 14:00 or a window such as 12:00-15:00.')),
          h('div', { class: 'row mt' }, h('a', { class: 'btn ghost sm', href: '/sample/manifest.csv', download: true }, icon('download', 15), 'CSV template'), h('a', { class: 'btn ghost sm', href: '/sample/manifest.xlsx', download: true }, icon('download', 15), 'Excel template')))),
      h('div', { class: 'mt2' }, card('Add a single parcel', 'plus', single)), h('div', { class: 'mt2' }, card('Recent imports', 'list', iv.recent)),
      h('div', { class: 'mt2' }, card('Sample data', 'shield', h('p', { class: 'muted small' }, 'Demo parcels are always labelled SAMPLE so they are never confused with real operational records. You can hide them with the data filter at the top, or remove them completely.'),
        h('div', { class: 'row mt' }, h('button', { class: 'btn ghost', onclick: async () => { try { const r = await api('/api/admin/sample', { method: 'POST', body: { action: 'load' } }); toast(`${r.imported} sample parcels loaded`, 'ok'); load(); loadManifests(); } catch (e) { toast(e.message, 'err'); } } }, 'Load sample data'),
          h('button', { class: 'btn ghost', onclick: async () => { if (!confirm('Remove ALL sample parcels and their history? Real data is not touched.')) return; try { const r = await api('/api/admin/sample', { method: 'POST', body: { action: 'clear' } }); toast(`${r.removed} sample parcels removed`, 'ok'); load(); loadManifests(); } catch (e) { toast(e.message, 'err'); } } }, 'Remove sample data')))));
    loadManifests();
  },
  update() { const cur = iv.dsel.value; fill(iv.dsel, h('option', { value: '' }, 'Assign driver later'), S.data.drivers.filter(d => d.active).map(d => h('option', { value: d.name }, d.name))); iv.dsel.value = cur; }
};
async function loadManifests() {
  try { const m = await api('/api/admin/manifests'); fill(iv.recent, m.length ? h('table', {}, h('thead', {}, h('tr', {}, ['When', 'File', 'Shop', 'Rows', 'Imported', 'Duplicates', 'Rejected', 'By'].map(x => h('th', {}, x)))), h('tbody', {}, m.map(x => h('tr', {}, h('td', {}, dt(x.at)), h('td', {}, x.filename, x.isSample ? h('span', { class: 'tag sample' }, 'SAMPLE') : null), h('td', {}, x.shop), h('td', {}, x.total), h('td', {}, x.imported), h('td', {}, x.duplicates), h('td', {}, x.errors), h('td', {}, x.by || '-'))))) : empty('upload', 'No manifests imported yet')); } catch { /* optional */ }
}

// ---------- notifications ----------
let nv = {};
const notifView = {
  mount() {
    const f = S.nf; nv = {}; nv.q = h('input', { type: 'search', placeholder: 'Search tracking number or recipient…', value: f.q, oninput: e => { f.q = e.target.value; clearTimeout(nv.t); nv.t = setTimeout(notifView.update, 250); } });
    nv.ch = h('select', { onchange: e => { f.channel = e.target.value; notifView.update(); } }, [['', 'SMS and email'], ['sms', 'SMS only'], ['email', 'Email only']].map(([v, l]) => h('option', { value: v }, l))); nv.st = h('select', { onchange: e => { f.status = e.target.value; notifView.update(); } }, [['', 'Any delivery status'], ['sent', 'Sent'], ['failed', 'Failed'], ['queued', 'Queued']].map(([v, l]) => h('option', { value: v }, l)));
    nv.unread = h('input', { type: 'checkbox', onchange: e => { S.unreadOnly = e.target.checked; notifView.update(); } }); nv.unread.checked = S.unreadOnly; nv.markAll = h('button', { class: 'btn ghost', onclick: async () => { try { await api('/api/admin/notifications/read', { method: 'POST', body: { all: true, scope: S.scope } }); toast('All marked as read', 'ok'); load(true); } catch (e) { toast(e.message, 'err'); } } }, icon('check', 16), 'Mark all read');
    nv.dt = h('select', { onchange: e => { f.all = e.target.value === 'all'; notifView.update(); } }, [['all', 'All dates'], ['day', 'Selected date only']].map(([v, l]) => h('option', { value: v }, l))); nv.dt.value = f.all ? 'all' : 'day';
    nv.ch.value = f.channel; nv.st.value = f.status; nv.sum = h('div', { class: 'kpis' }); nv.list = h('div', { class: 'tablewrap' });
    fill($('#main'), head('Notification history', 'Simulated SMS and email sent to customers. Each event notifies each recipient exactly once.'), nv.sum, h('div', { class: 'toolbar' }, h('div', { class: 'searchbox' }, icon('search', 17), nv.q), nv.dt, nv.ch, nv.st, h('label', { class: 'chk' }, nv.unread, 'Unread only'), nv.markAll), nv.list);
  },
  async update() {
    const f = S.nf; let rows; try { rows = await api(`/api/admin/notifications?date=${f.all ? 'all' : $('#date').value}&scope=${S.scope}&channel=${f.channel}&status=${f.status}&q=${encodeURIComponent(f.q)}`); } catch { return; }
    const allRows = rows; rows = S.unreadOnly ? rows.filter(n => !n.read) : rows; nv.rows = rows; const c = s => rows.filter(n => n.status === s).length;
    fill(nv.sum, [['total', 'Messages', rows.length, 'msg'], ['delivered', 'Sent', c('sent'), 'check'], ['failed', 'Failed', c('failed'), 'alert'], ['assigned', 'SMS', rows.filter(n => n.channel === 'sms').length, 'phone'], ['picked_up', 'Email', rows.filter(n => n.channel === 'email').length, 'mail']].map(([cl, l, v, i]) => h('div', { class: 'kpi ' + cl }, h('span', { class: 'ki' }, icon(i, 22)), h('span', {}, h('b', {}, v), h('span', { class: 'l' }, l)))));
    fill(nv.list, rows.length ? h('table', {}, h('thead', {}, h('tr', {}, ['', 'Time', 'Channel', 'Recipient', 'Parcel', 'Event', 'Message', 'Delivery'].map(x => h('th', {}, x)))), h('tbody', {}, rows.map(n => h('tr', { class: 'click' + (n.read ? '' : ' unread'), onclick: () => { if (!n.read) { n.read = true; api('/api/admin/notifications/read', { method: 'POST', body: { ids: [n.id] } }).then(() => load(true)).catch(() => {}); } openParcel(n.parcelId); } },
      h('td', { style: 'width:14px' }, n.read ? null : h('span', { class: 'udot', title: 'Unread' })), h('td', {}, dt(n.createdAt)), h('td', {}, h('span', { class: 'row', style: 'gap:6px;flex-wrap:nowrap' }, icon(n.channel === 'sms' ? 'msg' : 'mail', 16), n.channel.toUpperCase())), h('td', {}, n.recipient), h('td', {}, h('b', { class: 'mono' }, n.trackingNumber), h('span', { class: 'meta' }, n.recipientName)),
      h('td', {}, badge(n.trigger)), h('td', { style: 'max-width:340px' }, n.subject ? h('b', {}, n.subject) : null, h('span', { class: 'meta', style: 'white-space:normal' }, linkify(n.body))), h('td', {}, h('span', { class: 'badge ' + n.status }, n.status === 'sent' ? 'Sent ' + hm(n.sentAt) : n.status), n.failure ? h('span', { class: 'meta', style: 'color:var(--failed)' }, n.failure) : null))))) : empty('bell', 'No notifications match', 'Messages appear here when parcels are imported or change status.'));
  }
};

// ---------- rate management ----------
let rm = {};
const ratesView = {
  mount() { rm = {}; rm.box = h('div'); fill($('#main'), head('Rates & services', 'Control what the public shipping calculator charges. Changes apply immediately and are written to the audit log.'), rm.box); ratesView.load(); },
  update() { /* data is loaded from its own endpoint */ },
  async load() { try { rm.cfg = await api('/api/admin/rates/config'); ratesView.draw(); } catch (e) { fill(rm.box, h('div', { class: 'notice bad' }, e.message)); } },
  draw() {
    const C = rm.cfg, S = C.settings, num = (v, o = {}) => h('input', { type: 'number', step: o.step || '0.01', min: o.min ?? 0, value: v, ...o.attrs });
    const save = async (fn, okMsg) => { try { await fn(); toast(okMsg, 'ok'); await ratesView.load(); } catch (e) { toast(e.message, 'err'); } };
    const fields = [['dim_divisor', 'Dimensional divisor', '1'], ['fuel_pct', 'Fuel surcharge %', '0.1'], ['remote_fee', 'Remote area fee', '0.01'], ['pickup_fee', 'Doorstep pickup fee', '0.01'], ['customs_fee', 'Customs handling fee', '0.01'], ['round_step', 'Weight rounding (kg)', '0.1']];
    const sin = {}; fields.forEach(([k, , st]) => { sin[k] = num(S[k], { step: st }); }); sin.slots = h('input', { value: S.pickup_slots, placeholder: '09:00-12:00,12:00-15:00' }); sin.cap = num(S.pickup_capacity, { step: '1', min: 1 }); sin.days = h('input', { value: S.pickup_days, placeholder: '1,2,3,4,5,6 (0 = Sunday)' }); sin.currency = h('input', { value: S.currency, maxlength: 3 }); sin.home = h('input', { value: S.home_country, maxlength: 2 }); sin.pref = h('input', { value: S.remote_prefixes, placeholder: 'e.g. 63' });
    const settings = card('Calculation settings', 'tag', h('div', { class: 'setgrid' }, fields.map(([k, l]) => h('div', {}, h('label', { class: 'lbl' }, l), sin[k])), h('div', {}, h('label', { class: 'lbl' }, 'Currency (ISO)'), sin.currency), h('div', {}, h('label', { class: 'lbl' }, 'Home country (ISO)'), sin.home), h('div', {}, h('label', { class: 'lbl' }, 'Domestic remote postal prefixes'), sin.pref), h('div', {}, h('label', { class: 'lbl' }, 'Pickup time slots (HH:MM-HH:MM, comma separated)'), sin.slots), h('div', {}, h('label', { class: 'lbl' }, 'Pickups per slot (capacity)'), sin.cap), h('div', {}, h('label', { class: 'lbl' }, 'Pickup weekdays (0 = Sunday)'), sin.days)),
      h('div', { class: 'row mt' }, h('button', { class: 'btn', onclick: () => save(() => api('/api/admin/rates/settings', { method: 'PUT', body: { ...Object.fromEntries(fields.map(([k]) => [k, sin[k].value])), currency: sin.currency.value, home_country: sin.home.value, remote_prefixes: sin.pref.value, pickup_slots: sin.slots.value, pickup_capacity: sin.cap.value, pickup_days: sin.days.value } }), 'Settings saved') }, 'Save settings'), h('span', { class: 'muted small' }, 'Volumetric weight = length × width × height ÷ divisor.')));
    const svcCards = C.services.map(sv => {
      const rows = C.rates.filter(r => r.service_code === sv.code).sort((a, b) => a.zone - b.zone), name = h('input', { value: sv.name }), act = h('input', { type: 'checkbox', checked: sv.active }), pu = h('input', { type: 'checkbox', checked: sv.pickup_available }), vol = h('input', { type: 'checkbox', checked: sv.use_volumetric }), mx = num(sv.max_kg_per_pkg, { step: '0.5' }), mp = num(sv.min_packages, { step: '1', min: 1 });
      const ri = rows.map(r => ({ zone: r.zone, base: num(r.base_fee), kg: num(r.per_kg), min: num(r.min_charge), t1: num(r.transit_min, { step: '1' }), t2: num(r.transit_max, { step: '1' }) }));
      return h('div', { class: 'svc-block' }, h('h4', {}, name, h('span', { class: 'badge ' + (sv.active ? 'delivered' : 'imported') }, sv.active ? 'Active' : 'Hidden'), h('span', { class: 'muted small' }, sv.code + ' · ' + sv.scope)),
        h('div', { class: 'row' }, h('label', { class: 'chk' }, act, 'Active'), h('label', { class: 'chk' }, pu, 'Pickup available'), h('label', { class: 'chk' }, vol, 'Use volumetric weight'), h('label', { class: 'chk' }, 'Max kg/package', mx), h('label', { class: 'chk' }, 'Min packages', mp)),
        h('div', { class: 'tablewrap mt' }, h('table', { class: 'rate-tbl' }, h('thead', {}, h('tr', {}, ['Zone', 'Base fee', 'Per kg', 'Min charge', 'Transit min (days)', 'Transit max (days)'].map(x => h('th', {}, x)))), h('tbody', {}, ri.map(x => h('tr', {}, h('td', {}, x.zone === 0 ? 'Domestic' : 'Zone ' + x.zone), h('td', {}, x.base), h('td', {}, x.kg), h('td', {}, x.min), h('td', {}, x.t1), h('td', {}, x.t2)))))),
        h('div', { class: 'row mt' }, h('button', { class: 'btn', onclick: () => save(() => api('/api/admin/rates/services/' + sv.code, { method: 'PUT', body: { name: name.value, active: act.checked, pickupAvailable: pu.checked, useVolumetric: vol.checked, maxKg: mx.value, minPackages: mp.value, rates: ri.map(x => ({ zone: x.zone, baseFee: x.base.value, perKg: x.kg.value, minCharge: x.min.value, transitMin: x.t1.value, transitMax: x.t2.value })) } }), sv.name + ' saved') }, 'Save ' + sv.name)));
    });
    const cr = C.countries.map(c => { const zs = h('select', {}, [1, 2, 3, 4, 5, 6, 7, 8, 9].map(z => h('option', { value: z }, 'Zone ' + z))); zs.value = c.zone; const sup = h('input', { type: 'checkbox', checked: c.supported }), rem = h('input', { type: 'checkbox', checked: c.remote });
      return h('tr', {}, h('td', {}, h('b', {}, c.name), h('span', { class: 'meta' }, c.code)), h('td', {}, zs), h('td', {}, sup), h('td', {}, rem), h('td', {}, h('button', { class: 'btn ghost sm', onclick: () => save(() => api('/api/admin/rates/countries/' + c.code, { method: 'PUT', body: { zone: zs.value, supported: sup.checked, remote: rem.checked } }), c.name + ' saved') }, 'Save'))); });
    const logs = C.audit.length ? h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['When', 'Who', 'Action', 'Item'].map(x => h('th', {}, x)))), h('tbody', {}, C.audit.map(a => h('tr', {}, h('td', {}, dt(new Date(a.created_at).getTime())), h('td', {}, a.actor), h('td', {}, a.action), h('td', {}, a.entity || '-')))))) : h('p', { class: 'muted' }, 'No changes yet.');
    fill(rm.box, h('div', { class: 'warnbox' }, h('b', {}, 'Placeholder prices. '), 'The seeded rates are demonstration values, not real carrier prices. Replace them with your contract rates. The public calculator labels every price as an indicative estimate.'), settings, h('div', { class: 'mt' }),
      card('Services and zone rates', 'package', ...svcCards), h('div', { class: 'mt' }), card('Countries and zones', 'pin', h('p', { class: 'muted small' }, 'Zones are relative to the home country. Untick Supported to stop shipping to a country.'), h('div', { class: 'tablewrap' }, h('table', { class: 'rate-tbl' }, h('thead', {}, h('tr', {}, ['Country', 'Zone', 'Supported', 'Remote area', ''].map(x => h('th', {}, x)))), h('tbody', {}, cr)))), h('div', { class: 'mt' }), card('Audit log', 'list', logs));
  }
};

// ---------- reports ----------
let rv = {};
const reportsView = {
  mount() {
    rv = { box: h('div', {}) };
    fill($('#main'), head('Daily performance report', 'Change the date at the top of the page to view another day', h('button', { class: 'btn ghost', onclick: async () => { try { const r = await fetch(`/api/admin/report.csv?date=${$('#date').value}&scope=${S.scope}`, { headers: { Authorization: 'Bearer ' + localStorage.getItem(KEY) } }); downloadBlob(await r.blob(), `swiftroute-report-${$('#date').value}.csv`); } catch { toast('Download failed', 'err'); } } }, icon('download', 16), 'Download CSV'), h('button', { class: 'btn ghost', onclick: () => window.print() }, 'Print')), rv.box);
  },
  async update() {
    let r; try { r = await api(`/api/admin/report?date=${$('#date').value}&scope=${S.scope}`); } catch { return; }
    const p = v => (v == null ? '-' : v + '%'), seg = [['Delivered', r.delivered, 'var(--delivered)'], ['Failed', r.failed, 'var(--failed)'], ['Out for delivery', r.outForDelivery, 'var(--out_for_delivery)'], ['Other open', r.pending - r.outForDelivery, 'var(--imported)']];
    const K = [['Parcels imported', r.totalImported, 'package', 'total'], ['Assigned to drivers', r.assigned, 'user', 'assigned'], ['Delivered', r.delivered, 'check', 'delivered'], ['Failed deliveries', r.failed, 'alert', 'failed'], ['Pending', r.pending, 'clock', 'imported'], ['Success rate', p(r.successRate), 'chart', 'delivered'], ['On-time rate', p(r.onTimeRate), 'clock', 'out_for_delivery'], ['Failed attempts', r.failedAttempts, 'rot', 'late']];
    const hrs = Object.keys(r.byHour).sort(), mx = Math.max(1, ...hrs.map(k => r.byHour[k].delivered + r.byHour[k].failed)), reasons = Object.entries(r.failReasons), rmax = Math.max(1, ...reasons.map(x => x[1]));
    fill(rv.box, h('p', { class: 'muted small', style: 'margin-bottom:12px' }, `Report for ${r.date}. Success rate = delivered ÷ (delivered + failed). ${r.manifests.uploads} manifest upload(s) on this date.`),
      h('div', { class: 'kpis' }, K.map(([l, v, i, c]) => h('div', { class: 'kpi ' + c }, h('span', { class: 'ki' }, icon(i, 22)), h('span', {}, h('b', {}, v), h('span', { class: 'l' }, l))))),
      h('div', { class: 'grid2' }, card('Status breakdown', 'chart', h('div', { class: 'stack' }, seg.map(([l, v, c]) => h('i', { title: l, style: `width:${r.totalImported ? v * 100 / r.totalImported : 0}%;background:${c}` }))), h('div', { class: 'legend' }, seg.map(([l, v, c]) => h('span', { style: '--c:' + c }, `${l} ${v}`))),
        h('h3', { class: 't mt2' }, icon('clock', 18), 'Deliveries by hour'), hrs.length ? h('div', { class: 'hours' }, hrs.map(k => h('div', { title: `${r.byHour[k].delivered} delivered, ${r.byHour[k].failed} failed` }, h('i', { style: `height:${(r.byHour[k].delivered + r.byHour[k].failed) * 100 / mx}%` }), k + 'h'))) : h('p', { class: 'muted small' }, 'No completed deliveries yet')),
        card('Failed delivery reasons', 'alert', reasons.length ? reasons.map(([k, v]) => h('div', { class: 'brow' }, h('span', { class: 'bl' }, k), h('div', { class: 'bt' }, h('i', { style: `width:${v * 100 / rmax}%` })), h('b', {}, v))) : h('p', { class: 'muted small' }, 'No failed deliveries on this date'))),
      h('div', { class: 'mt2' }, card('Last 7 days: promised vs actual', 'chart', trendChart(r.trend), h('div', { class: 'tablewrap mt' }, h('table', {}, h('thead', {}, h('tr', {}, ['Date', 'Parcels', 'Delivered', 'Failed', 'On time', 'Customer rating'].map(x => h('th', {}, x)))), h('tbody', {}, r.trend.map(t => h('tr', {}, h('td', {}, t.date), h('td', {}, t.total), h('td', {}, t.delivered), h('td', {}, t.failed), h('td', {}, p(t.onTimeRate)), h('td', {}, t.rated ? t.rating + ' / 5 (' + t.rated + ')' : '-')))))), h('p', { class: 'muted small mt' }, 'On time = delivered by the promised time. Rating = average stars customers gave after delivery. Today: ' + (r.rating.avg ? r.rating.avg + ' / 5 from ' + r.rating.count + ' rating(s)' : 'no ratings yet') + '.'))),
      h('div', { class: 'mt2' }, card('Driver performance', 'users', r.drivers.length ? h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Driver', 'Assigned', 'Delivered', 'Failed', 'Open', 'On time', 'Success'].map(x => h('th', {}, x)))), h('tbody', {}, r.drivers.map(d => h('tr', {}, h('td', {}, h('b', {}, d.name)), [d.assigned, d.delivered, d.failed, d.open, d.onTime, p(d.successRate)].map(v => h('td', {}, v))))))) : empty('users', 'No driver activity on this date'))));
  }
};

// ---------- pickups ----------
let pk = {};
const PKS = { requested: 'imported', confirmed: 'assigned', assigned: 'assigned', enroute: 'out_for_delivery', picked_up: 'delivered', failed: 'failed', rescheduled: 'imported' };
const PKL = { requested: 'Requested', confirmed: 'Confirmed', assigned: 'Assigned', enroute: 'En route', picked_up: 'Picked up', failed: 'Failed pickup', rescheduled: 'Rescheduled' };
const pkBadge = s => h('span', { class: 'badge ' + PKS[s] }, icon(s === 'failed' ? 'alert' : s === 'picked_up' ? 'check' : 'clock', 13), PKL[s] || s);
const pickupsView = {
  mount() {
    pk = { f: pk.f || { status: 'open', date: '' }, open: pk.open || null, last: '' };
    pk.status = h('select', { 'aria-label': 'Status', onchange: e => { pk.f.status = e.target.value; pickupsView.update(true); } }, [['open', 'Open pickups'], ['all', 'All'], ...Object.entries(PKL)].map(([v, l]) => h('option', { value: v }, l))); pk.status.value = pk.f.status;
    pk.date = h('input', { type: 'date', value: pk.f.date, 'aria-label': 'Pickup date', onchange: e => { pk.f.date = e.target.value; pickupsView.update(true); } }); pk.box = h('div');
    fill($('#main'), head('Pickups', 'Doorstep pickup requests from customer bookings. Confirm, assign a pickup person and mark the result. A parcel joins delivery planning only after pickup is done.', h('button', { class: 'btn ghost', onclick: () => { pk.f = { status: 'open', date: '' }; pk.status.value = 'open'; pk.date.value = ''; pickupsView.update(true); } }, 'Clear filters')), h('div', { class: 'filters' }, pk.status, pk.date), pk.box);
  },
  async update(force) {
    let r; try { r = await api('/api/admin/pickups?status=' + pk.f.status + (pk.f.date ? '&date=' + pk.f.date : '')); } catch { return; }
    const sig = JSON.stringify(r); if (!force && sig === pk.last) return; pk.last = sig; pk.r = r; pickupsView.draw();
  },
  draw() {
    const r = pk.r, c = r.counts, n = k => c[k] || 0;
    const K = [['imported', 'Waiting for confirmation', n('requested') + n('rescheduled'), 'clock'], ['assigned', 'Confirmed or assigned', n('confirmed') + n('assigned'), 'user'], ['out_for_delivery', 'En route', n('enroute'), 'truck'], ['delivered', 'Picked up', n('picked_up'), 'check'], ['failed', 'Failed pickups', n('failed'), 'alert']];
    const days = [...new Set(r.week.map(w => w.d))]; const week = []; for (let i = 0; i < 7; i++) { const d = new Date(r.today + 'T00:00:00'); d.setDate(d.getDate() + i); week.push(d.toISOString().slice(0, 10)); }
    const cnt = (d, s) => (r.week.find(w => w.d === d && w.slot === s) || {}).n || 0;
    const strip = h('div', { class: 'tablewrap' }, h('table', { class: 'pkweek' }, h('thead', {}, h('tr', {}, h('th', {}, 'Slot'), week.map(d => h('th', {}, new Date(d + 'T00:00:00').toLocaleDateString('en', { weekday: 'short', day: 'numeric' }))))), h('tbody', {}, r.slots.map(s => h('tr', {}, h('td', {}, h('b', {}, s.replace('-', ' – '))), week.map(d => { const v = cnt(d, s); return h('td', { class: v >= r.capacity ? 'full' : v ? 'some' : '' }, v + ' / ' + r.capacity); }))))));
    const rows = r.pickups.map(k => [h('tr', { class: 'clickrow' + (pk.open === k.id ? ' open' : ''), onclick: () => { pk.open = pk.open === k.id ? null : k.id; pickupsView.draw(); } }, h('td', {}, h('b', { class: 'mono' }, k.ref)), h('td', {}, k.date, h('span', { class: 'meta' }, k.slot.replace('-', ' – '))), h('td', {}, k.contactName, h('span', { class: 'meta' }, k.contactPhone)), h('td', {}, k.address, h('span', { class: 'meta' }, k.city + ' ' + k.postal)), h('td', {}, (k.parcels || []).map(p => h('div', { class: 'mono small' }, p.tracking))), h('td', {}, k.driverName || '-'), h('td', {}, pkBadge(k.status), k.attempt > 1 ? h('span', { class: 'meta' }, 'attempt ' + k.attempt) : null)), pk.open === k.id ? h('tr', { class: 'detailrow' }, h('td', { colspan: 7 }, h('div', { id: 'pkd' + k.id }, 'Loading…'))) : null]);
    fill(pk.box, h('div', { class: 'kpis' }, K.map(([cl, l, v, i]) => h('div', { class: 'kpi ' + cl }, h('span', { class: 'ki' }, icon(i, 22)), h('span', {}, h('b', {}, v), h('span', { class: 'l' }, l))))),
      card('Next 7 days: booked pickups per slot', 'chart', strip, h('p', { class: 'muted small mt' }, 'Capacity per slot is set in Rates & Services. Failed pickups do not use capacity.')),
      h('div', { class: 'mt2' }, card(`Pickup requests (${r.pickups.length})`, 'truck', r.pickups.length ? h('div', { class: 'tablewrap' }, h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, ['Ref', 'When', 'Contact', 'Pickup address', 'Parcel', 'Pickup person', 'Status'].map(x => h('th', {}, x)))), h('tbody', {}, rows))) : empty('truck', 'No pickups match these filters'))));
    if (pk.open) pickupsView.detail(pk.open);
  },
  async detail(id) {
    const box = document.getElementById('pkd' + id); if (!box) return; let d, dr; try { d = await api('/api/admin/pickups/' + id); dr = (S.data && S.data.drivers) || []; } catch (e) { fill(box, e.message); return; }
    const k = d.pickup, R = pk.r, act = async (action, extra = {}) => { try { await api('/api/admin/pickups/' + id + '/action', { method: 'POST', body: { action, requestId: crypto.randomUUID(), ...extra } }); toast('Updated', 'ok'); pickupsView.update(true); load(); } catch (e) { toast(e.message, 'err'); } };
    const drv = h('select', { 'aria-label': 'Pickup person' }, h('option', { value: '' }, 'Choose pickup person'), dr.filter(x => x.active !== false).map(x => h('option', { value: x.id }, x.name))); if (k.driverId) drv.value = k.driverId;
    const reason = h('select', { 'aria-label': 'Failure reason' }, h('option', { value: '' }, 'Failure reason'), R.failReasons.map(x => h('option', { value: x }, x)));
    const nd = h('input', { type: 'date', min: R.today, value: k.date, 'aria-label': 'New date' }), ns = h('select', { 'aria-label': 'New slot' }, R.slots.map(s => h('option', { value: s }, s.replace('-', ' – ')))); ns.value = k.slot;
    const open = !['picked_up'].includes(k.status), can = (...s) => s.includes(k.status), btn = (l, fn, cls = '') => h('button', { class: 'btn sm ' + cls, onclick: e => { e.stopPropagation(); fn(); } }, l);
    fill(box, h('div', { class: 'pkd' }, h('div', { class: 'pkd-info' }, h('dl', { class: 'info' }, h('dt', {}, 'Type'), h('dd', {}, k.type), h('dt', {}, 'Instructions'), h('dd', {}, k.instructions || '-'), h('dt', {}, 'Parcels'), h('dd', {}, d.parcels.map(p => p.tracking + ' (' + p.recipient + ')').join(', ') || '-'), k.failureReason && k.status === 'failed' ? [h('dt', {}, 'Failure'), h('dd', {}, k.failureReason)] : null)),
      open ? h('div', { class: 'pkd-act' }, h('div', { class: 'row wrap' }, can('requested', 'rescheduled') ? btn('Confirm pickup', () => act('confirm')) : null, drv, btn(k.status === 'assigned' ? 'Change pickup person' : 'Assign', () => drv.value ? act('assign', { driverId: drv.value }) : toast('Choose a pickup person', 'err'), 'ghost'),
        can('assigned') ? btn('Mark en route', () => act('enroute'), 'ghost') : null, can('assigned', 'enroute') ? btn('Mark picked up', () => act('picked_up')) : null),
        can('failed') ? null : h('div', { class: 'row wrap' }, reason, btn('Mark failed', () => reason.value ? act('failed', { reason: reason.value }) : toast('Choose the failure reason', 'err'), 'ghost danger')),
        h('div', { class: 'row wrap' }, nd, ns, btn('Reschedule', () => act('reschedule', { date: nd.value, slot: ns.value }), 'ghost'))) : h('p', { class: 'muted small' }, 'Pickup is complete. The parcel is now in delivery planning.'),
      h('div', { class: 'pkd-hist' }, h('h4', {}, 'History'), d.events.map(e => h('div', { class: 'small', style: 'padding:4px 0;border-bottom:1px solid var(--line)' }, h('b', {}, PKL[e.status] || e.status), ' · ', dt(e.at), ' · ', e.actor, e.driverName ? ' · ' + e.driverName : '', e.reason ? ' · ' + e.reason : '', e.note ? ' · ' + e.note : '')))));
  }
};

// ---------- international ----------
let iw = {};
const IMS = { customs_hold: 'failed', delivery_failed: 'failed', returned: 'failed', delivered: 'delivered' };
const intlBadge = x => h('span', { class: 'badge ' + (IMS[x.stage] || (x.stage ? 'out_for_delivery' : 'imported')) }, icon(x.stage === 'customs_hold' || x.stage === 'delivery_failed' ? 'alert' : x.stage === 'delivered' ? 'check' : 'clock', 13), x.stageLabel);
const intlView = {
  mount() { iw = { f: iw.f || 'all', open: iw.open || null, last: '' }; iw.sel = h('select', { 'aria-label': 'Filter', onchange: e => { iw.f = e.target.value; intlView.update(true); } }, [['all', 'All shipments'], ['hold', 'Held by customs'], ['waiting', 'Waiting for pickup or export'], ['transit', 'In progress'], ['done', 'Delivered or returned']].map(([v, l]) => h('option', { value: v }, l))); iw.sel.value = iw.f; iw.box = h('div');
    fill($('#main'), head('International', 'Export shipments from customer bookings. Update each milestone as the parcel moves. Customers see these steps on their tracking page, so enter them as they happen.'), h('div', { class: 'filters' }, iw.sel), iw.box); },
  async update(force) {
    let r; try { r = await api('/api/admin/international?stage=' + iw.f); } catch { return; }
    const sig = JSON.stringify(r); if (!force && sig === iw.last) return; iw.last = sig; iw.r = r; intlView.draw();
  },
  draw() {
    const r = iw.r, c = r.counts, K = [['failed', 'Held by customs', c.hold, 'alert'], ['imported', 'Waiting', c.waiting, 'clock'], ['out_for_delivery', 'In progress', c.transit, 'truck'], ['delivered', 'Delivered or returned', c.done, 'check']];
    const rows = r.shipments.map(x => [h('tr', { class: 'clickrow' + (iw.open === x.id ? ' open' : ''), onclick: () => { iw.open = iw.open === x.id ? null : x.id; intlView.draw(); } }, h('td', {}, h('b', { class: 'mono' }, x.tracking)), h('td', {}, x.from, h('span', { class: 'meta' }, '→ ' + x.to)), h('td', {}, x.sender, h('span', { class: 'meta' }, x.recipient)), h('td', {}, x.service === 'intl_exp' ? 'Express' : 'Economy', h('span', { class: 'meta' }, x.ctype || '')), h('td', {}, x.declared != null ? x.declared + ' ' + (x.currency || '') : '-'), h('td', {}, intlBadge(x))), iw.open === x.id ? h('tr', { class: 'detailrow' }, h('td', { colspan: 6 }, h('div', { id: 'ivd' + x.id }, 'Loading…'))) : null]);
    fill(iw.box, h('div', { class: 'kpis' }, K.map(([cl, l, n, ic]) => h('div', { class: 'kpi ' + cl }, icon(ic, 20), h('b', {}, n || 0), h('span', {}, l)))),
      h('div', { class: 'mt2' }, card(`International shipments (${r.shipments.length})`, 'globe', r.shipments.length ? h('div', { class: 'tablewrap' }, h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, ['Tracking', 'Route', 'Sender and receiver', 'Service', 'Declared value', 'Stage'].map(x => h('th', {}, x)))), h('tbody', {}, rows))) : empty('globe', 'No international shipments match this filter', 'They appear here when a customer books an international shipment.'))));
    if (iw.open) intlView.detail(iw.open);
  },
  async detail(id) {
    const box = document.getElementById('ivd' + id); if (!box) return; let d; try { d = (await api('/api/admin/parcels/' + id)).international; } catch (e) { fill(box, e.message); return; }
    if (!d) { fill(box, 'Not an international shipment'); return; }
    const note = h('input', { placeholder: 'Note for the customer (optional)', maxlength: 300, 'aria-label': 'Note' }), reasonSel = h('select', { 'aria-label': 'Reason' }, h('option', { value: '' }, 'Reason (for holds and failed deliveries)'), [...new Set([...d.holdReasons, ...d.failReasons])].map(x => h('option', { value: x }, x)));
    const go = async code => { try { await api('/api/admin/parcels/' + id + '/milestone', { method: 'POST', body: { code, requestId: crypto.randomUUID(), note: note.value, reason: reasonSel.value } }); toast('Milestone saved', 'ok'); intlView.update(true); load(); } catch (e) { toast(e.message, 'err'); } };
    const C = d.customs;
    fill(box, h('div', { class: 'pkd' }, h('div', { class: 'pkd-info' }, h('dl', { class: 'info' }, h('dt', {}, 'Route'), h('dd', {}, `${d.from.city}, ${d.from.countryName} to ${d.to.city}, ${d.to.countryName}`), h('dt', {}, 'Customs'), h('dd', {}, C ? `${C.contentLabel}, ${C.totalValue} ${C.currency}, ${C.incoterm}` : '-'), h('dt', {}, 'Items'), h('dd', {}, C ? C.items.map(i => `${i.qty} × ${i.description} (${i.originCountry}${i.hsCode ? ', HS ' + i.hsCode : ''})`).join('; ') : '-'), C && C.receiverTaxId ? [h('dt', {}, 'Receiver tax ID'), h('dd', {}, C.receiverTaxId)] : null, d.hold ? [h('dt', {}, 'Customs hold'), h('dd', {}, (d.hold.reason || '') + (d.hold.note ? ' · ' + d.hold.note : ''))] : null)),
      h('div', { class: 'pkd-act' }, !d.collected ? h('p', { class: 'muted small' }, 'Waiting for the sender pickup to be completed in Pickups. Milestones open after that.') : d.next.length ? [h('b', { class: 'small' }, 'Next milestone'), h('div', { class: 'row wrap' }, d.next.map(n => h('button', { class: 'btn sm' + (n.code === 'customs_hold' || n.code === 'returned' || n.code === 'delivery_failed' ? ' ghost danger' : ''), onclick: e => { e.stopPropagation(); if (n.needsReason && !reasonSel.value) return toast('Choose the reason first', 'err'); go(n.code); } }, n.label))), h('div', { class: 'row wrap' }, reasonSel, note)] : h('p', { class: 'muted small' }, 'This shipment is complete.'))));
  }
};

// ---------- finance and staff (v16) ----------
const money = (v, cur) => { try { return new Intl.NumberFormat('en', { style: 'currency', currency: cur || 'USD' }).format(v); } catch { return (cur || '') + ' ' + Number(v).toFixed(2); } };
const dshort = t => t ? new Date(t).toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' }) : '-';
let fv2 = {};
const invoicesView = {
  mount() {
    fv2 = { status: fv2.status || '', q: '', open: null };
    const sel = h('select', { 'aria-label': 'Status', onchange: e => { fv2.status = e.target.value; invoicesView.load(); } }, [['', 'All invoices'], ['unpaid', 'Unpaid'], ['paid', 'Paid']].map(([v, l]) => h('option', { value: v }, l))); sel.value = fv2.status;
    const q = h('input', { type: 'search', placeholder: 'Search number, customer or tracking', 'aria-label': 'Search', oninput: e => { fv2.q = e.target.value; clearTimeout(fv2.t); fv2.t = setTimeout(invoicesView.load, 300); } });
    fv2.box = h('div'); fill($('#main'), head('Invoices', 'Invoices are created when a signed-in customer books. Mark them paid after you collect payment at pickup.'), h('div', { class: 'filters' }, sel, q), fv2.box); invoicesView.load();
  },
  update() {},
  async load() { try { fv2.r = await api('/api/admin/invoices?status=' + fv2.status + '&q=' + encodeURIComponent(fv2.q)); invoicesView.draw(); } catch (e) { fill(fv2.box, h('div', { class: 'notice bad' }, e.message)); } },
  async setPaid(i, paid, method) { try { await api('/api/admin/invoices/' + i.id + '/paid', { method: 'POST', body: { paid, method } }); toast(paid ? 'Marked as paid' : 'Marked as unpaid', 'ok'); invoicesView.load(); } catch (e) { toast(e.message, 'err'); } },
  async detail(i) {
    const box = document.getElementById('invd' + i.id); if (!box) return; let d; try { d = await api('/api/admin/invoices/' + i.id); } catch (e) { fill(box, e.message); return; }
    const m = h('select', { 'aria-label': 'Payment method' }, ['cash', 'card', 'transfer', 'other'].map(x => h('option', { value: x }, x[0].toUpperCase() + x.slice(1))));
    fill(box, h('div', { class: 'pkd' }, h('div', { class: 'pkd-info' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Description'), h('th', {}, 'Amount'))), h('tbody', {}, d.lines.map(l => h('tr', {}, h('td', {}, l.description), h('td', {}, money(l.amount, d.currency)))), h('tr', {}, h('td', {}, h('b', {}, 'Total')), h('td', {}, h('b', {}, money(d.total, d.currency))))))),
      h('div', { class: 'pkd-act' }, i.status === 'paid' ? [h('p', { class: 'small' }, `Paid ${dshort(i.paidAt)} by ${i.paidBy || '-'} (${i.method || 'other'})`), h('div', { class: 'row' }, h('button', { class: 'btn ghost sm', onclick: () => invoicesView.setPaid(i, false) }, 'Mark as unpaid'), h('a', { class: 'btn ghost sm', href: '/invoice?staff=1&id=' + i.id, target: '_blank', rel: 'noopener' }, icon('download', 16), 'Print or save as PDF'))] : [h('b', { class: 'small' }, 'Payment received'), h('div', { class: 'row wrap' }, m, h('button', { class: 'btn', onclick: () => invoicesView.setPaid(i, true, m.value) }, icon('check', 16), 'Mark as paid')), h('a', { class: 'btn ghost sm', href: '/invoice?staff=1&id=' + i.id, target: '_blank', rel: 'noopener' }, icon('download', 16), 'Print or save as PDF')])));
  },
  draw() {
    const r = fv2.r, t = r.totals, cur = (r.invoices[0] || {}).currency || 'USD';
    const rows = r.invoices.map(i => [h('tr', { class: 'clickrow' + (fv2.open === i.id ? ' open' : ''), onclick: () => { fv2.open = fv2.open === i.id ? null : i.id; invoicesView.draw(); } }, h('td', {}, h('b', { class: 'mono' }, i.number)), h('td', {}, i.customer, h('span', { class: 'meta' }, i.email)), h('td', {}, i.tracking || i.batch || '-'), h('td', {}, dshort(i.issuedAt)), h('td', {}, money(i.total, i.currency)), h('td', {}, h('span', { class: 'badge ' + (i.status === 'paid' ? 'delivered' : 'failed') }, icon(i.status === 'paid' ? 'check' : 'clock', 13), i.status === 'paid' ? 'Paid' : 'Unpaid'))), fv2.open === i.id ? h('tr', { class: 'detailrow' }, h('td', { colspan: 6 }, h('div', { id: 'invd' + i.id }, 'Loading…'))) : null]);
    fill(fv2.box, h('div', { class: 'kpis' }, [['failed', 'Unpaid', t.unpaid + ' · ' + money(t.unpaidAmount, cur), 'clock'], ['delivered', 'Paid', t.paid + ' · ' + money(t.paidAmount, cur), 'check']].map(([cl, l, n, ic]) => h('div', { class: 'kpi ' + cl }, icon(ic, 20), h('b', {}, n), h('span', {}, l)))),
      r.invoices.length ? h('div', { class: 'tablewrap mt' }, h('table', {}, h('thead', {}, h('tr', {}, ['Invoice', 'Customer', 'Parcel or batch', 'Issued', 'Total', 'Status'].map(x => h('th', {}, x)))), h('tbody', {}, rows))) : h('div', { class: 'empty' }, 'No invoices yet. They appear when a signed-in customer books a shipment.'));
    if (fv2.open) invoicesView.detail(r.invoices.find(x => x.id === fv2.open) || { id: fv2.open });
  }
};
const customersView = {
  mount() { fv2 = { q: '' }; const q = h('input', { type: 'search', placeholder: 'Search name or email', 'aria-label': 'Search', oninput: e => { fv2.q = e.target.value; clearTimeout(fv2.t); fv2.t = setTimeout(customersView.load, 300); } }); fv2.box = h('div'); fill($('#main'), head('Customers', 'Customers who created an account. Guests who book without an account are not listed.'), h('div', { class: 'filters' }, q), fv2.box); customersView.load(); },
  update() {},
  async load() { try { const r = await api('/api/admin/customers?q=' + encodeURIComponent(fv2.q)); fill(fv2.box, r.customers.length ? h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Customer', 'Phone', 'Joined', 'Shipments', 'Invoices', 'Billed', 'Unpaid'].map(x => h('th', {}, x)))), h('tbody', {}, r.customers.map(c => h('tr', {}, h('td', {}, h('b', {}, c.name), h('span', { class: 'meta' }, c.email)), h('td', {}, c.phone || '-'), h('td', {}, dshort(c.joinedAt)), h('td', {}, c.shipments), h('td', {}, c.invoices), h('td', {}, money(c.billed)), h('td', {}, c.owed ? h('b', { style: 'color:var(--failed)' }, money(c.owed)) : '-')))))) : h('div', { class: 'empty' }, 'No customers found.')); } catch (e) { fill(fv2.box, h('div', { class: 'notice bad' }, e.message)); } }
};
let sv = {};
const staffView = {
  mount() { sv = { box: h('div') }; fill($('#main'), head('Staff & roles', 'Give each person their own sign-in and only the access their job needs.'), sv.box); staffView.load(); },
  update() {},
  async load() { try { sv.r = await api('/api/admin/staff'); staffView.draw(); } catch (e) { fill(sv.box, h('div', { class: 'notice bad' }, e.message)); } },
  draw() {
    const R = sv.r.roles, un = h('input', { placeholder: 'Username (letters, numbers)', required: true, maxlength: 30, autocomplete: 'off' }), nm = h('input', { placeholder: 'Full name', required: true, maxlength: 60 }), pw = h('input', { type: 'password', placeholder: 'Password (8+ with a letter and a number)', required: true, autocomplete: 'new-password' }), rl = h('select', { 'aria-label': 'Role' }, R.map(x => h('option', { value: x.code }, x.label)));
    const form = h('form', { onsubmit: async e => { e.preventDefault(); try { await api('/api/admin/staff', { method: 'POST', body: { username: un.value, name: nm.value, password: pw.value, role: rl.value } }); toast('Staff account created', 'ok'); staffView.load(); } catch (x) { toast(x.message, 'err'); } } }, un, h('div', { style: 'height:8px' }), nm, h('div', { style: 'height:8px' }), rl, h('div', { style: 'height:8px' }), pw, h('button', { class: 'btn block mt' }, icon('plus', 16), 'Add staff'));
    const upd = async (u, body, msg) => { try { await api('/api/admin/staff/' + u.id, { method: 'PUT', body }); toast(msg, 'ok'); staffView.load(); } catch (x) { toast(x.message, 'err'); } };
    const rows = sv.r.staff.map(u => { const s2 = h('select', { 'aria-label': 'Role of ' + u.name, onchange: e => upd(u, { role: e.target.value }, 'Role updated') }, R.map(x => h('option', { value: x.code }, x.label))); s2.value = u.role;
      return h('tr', {}, h('td', {}, h('b', {}, u.name), h('span', { class: 'meta' }, u.username)), h('td', {}, s2), h('td', {}, u.lastLogin ? dshort(u.lastLogin) : 'Never'), h('td', {}, h('span', { class: 'badge ' + (u.active ? 'delivered' : 'failed') }, u.active ? 'Active' : 'Disabled')), h('td', {}, h('div', { class: 'row' }, h('button', { class: 'btn ghost sm', onclick: () => upd(u, { active: !u.active }, u.active ? 'Account disabled' : 'Account enabled') }, u.active ? 'Disable' : 'Enable'), h('button', { class: 'btn ghost sm', onclick: () => { const p = prompt('New password for ' + u.name + ' (8+ characters, a letter and a number)'); if (p) upd(u, { password: p }, 'Password reset'); } }, 'Reset password')))); });
    fill(sv.box, h('div', { class: 'grid3' }, h('div', {}, card('Roles', 'shield', h('dl', { class: 'info' }, R.map(x => [h('dt', {}, x.label), h('dd', {}, x.desc)]))), h('div', { class: 'tablewrap mt' }, sv.r.staff.length ? h('table', {}, h('thead', {}, h('tr', {}, ['Staff', 'Role', 'Last sign-in', 'Status', ''].map(x => h('th', {}, x)))), h('tbody', {}, rows)) : h('div', { class: 'empty' }, 'No staff accounts yet. The main admin (set in the server settings) always works.'))), card('Add a staff member', 'user', form)));
  }
};

const VIEWS = { dashboard: dash, parcels: parcelsView, drivers: driversView, import: importView, notifications: notifView, reports: reportsView, failed: failedView, rates: ratesView, pickups: pickupsView, international: intlView, invoices: invoicesView, customers: customersView, staff: staffView };
async function start() { $('#login').classList.add('hide'); $('#app').classList.remove('hide'); try { S.me = await api('/api/admin/me'); } catch { return; } const rb = $('#role'); if (rb) rb.textContent = S.me.name + ' · ' + S.me.label; if (location.hash && !allowed(location.hash.replace(/^#\//, ''))) location.hash = ''; route(); load(); connect(); }
localStorage.getItem(KEY) ? start() : showLogin();
