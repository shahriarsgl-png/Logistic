'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
// Tiny DOM builder: children may be nested arrays, null or strings. Text is always inserted as text (never HTML).
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, ''); else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const k of kids.flat(Infinity)) { if (k == null || k === false) continue; e.append(k.nodeType ? k : document.createTextNode(String(k))); }
  return e;
}
function fill(el, ...kids) { el.replaceChildren(...kids.flat(Infinity).filter(k => k != null && k !== false).map(k => (k.nodeType ? k : document.createTextNode(String(k))))); return el; }
const ICONS = {
  globe: '<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
  check: '<polyline points="20 6 9 17 4 12"/>', x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>', clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  calc: '<rect x="4" y="2" width="16" height="20" rx="2"/><line x1="8" y1="6" x2="16" y2="6"/><line x1="8" y1="11" x2="8.01" y2="11"/><line x1="12" y1="11" x2="12.01" y2="11"/><line x1="16" y1="11" x2="16.01" y2="11"/><line x1="8" y1="15" x2="8.01" y2="15"/><line x1="12" y1="15" x2="16" y2="15"/>',
  tag: '<path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L2 12V2h10l8.6 8.6a2 2 0 0 1 0 2.8z"/><line x1="7" y1="7" x2="7.01" y2="7"/>',
  home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
  pin: '<path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z"/><path d="M9 12l2 2 4-4"/>',
  bolt: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
  menu: '<line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>',
  alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>',
  pin: '<path d="M21 10c0 7-9 13-9 13S3 17 3 10a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>', camera: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
  package: '<path d="M16.5 9.4 7.5 4.2"/><path d="M21 16V8a2 2 0 0 0-1-1.7l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.7l7 4a2 2 0 0 0 2 0l7-4a2 2 0 0 0 1-1.7z"/><polyline points="3.3 7 12 12 20.7 7"/><line x1="12" y1="22" x2="12" y2="12"/>',
  truck: '<rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/>', search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  refresh: '<polyline points="23 4 23 10 17 10"/><path d="M20.5 15a9 9 0 1 1-2.1-9.4L23 10"/>', upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>', nav: '<polygon points="3 11 22 2 13 21 11 13 3 11"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>', msg: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  mail: '<path d="M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/><polyline points="22 6 12 13 2 6"/>', user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.9"/><path d="M16 3.1a4 4 0 0 1 0 7.8"/>', chart: '<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>',
  grid: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/>', bell: '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>', ext: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>',
  play: '<polygon points="5 3 19 12 5 21 5 3"/>', list: '<line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/>',
  note: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>', plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/>', route: '<circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/>', rot: '<polyline points="1 4 1 10 7 10"/><path d="M3.5 15a9 9 0 1 0 2.1-9.4L1 10"/>', box: '<path d="M21 8v13H3V8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/>'
};
function icon(name, size = 18) { // static strings only, never user input
  const e = document.createElement('span'); e.className = 'ic';
  e.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`; return e;
}
function brand(tag) {
  const a = h('a', { class: 'brand', href: '/', 'aria-label': 'SwiftRoute Logistic home' }, h('img', { src: '/brand/emblem-96.png', alt: '', width: 38, height: 38 }), h('span', {}, h('b', {}, 'SwiftRoute'), h('small', {}, 'Logistic')));
  if (tag) a.append(h('span', { class: 'chip', style: 'margin-left:6px' }, tag)); return a;
}
$$('[data-brand]').forEach(el => el.replaceWith(brand(el.dataset.brand)));

const LABEL = { imported: 'Manifest Imported', assigned: 'Assigned to Driver', picked_up: 'Picked Up', out_for_delivery: 'Out for Delivery', delivered: 'Delivered', failed: 'Failed Delivery', booked: 'Booking confirmed', booked_receiver: 'Incoming parcel', pickup_confirmed: 'Pickup confirmed', pickup_done: 'Pickup done', dispatched: 'On its way', pickup_failed: 'Pickup failed', pickup_rescheduled: 'Pickup rescheduled' };
const SICON = { imported: 'list', assigned: 'user', picked_up: 'package', out_for_delivery: 'truck', delivered: 'check', failed: 'alert' };
const ORDER = ['imported', 'assigned', 'picked_up', 'out_for_delivery', 'delivered'];
const badge = (s, label) => h('span', { class: 'badge ' + s }, icon(SICON[s] || 'clock', 13), label || LABEL[s] || s);
const pad = n => String(n).padStart(2, '0');
const hm = ms => { const d = new Date(ms); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
const hms = ms => hm(ms) + ':' + pad(new Date(ms).getSeconds());
const dt = ms => { const d = new Date(ms), t = new Date(); return (d.toDateString() === t.toDateString() ? 'Today' : d.toLocaleDateString([], { month: 'short', day: 'numeric' })) + ' ' + hm(ms); };
const initials = n => String(n || '?').split(/\s+/).map(x => x[0]).slice(0, 2).join('').toUpperCase();
function ago(ms) {
  if (!ms) return 'not seen yet'; const s = (Date.now() - ms) / 1000;
  if (s < 45) return 'just now'; if (s < 90) return '1 min ago'; if (s < 3600) return Math.round(s / 60) + ' min ago'; if (s < 86400) return Math.round(s / 3600) + ' h ago'; return Math.round(s / 86400) + ' d ago';
}
const linkify = text => String(text).split(/(https?:\/\/[^\s]+)/).map((p, i) => (i % 2 ? h('a', { href: p, target: '_blank', rel: 'noopener', onclick: e => e.stopPropagation() }, p.replace(/^https?:\/\//, '').slice(0, 42)) : p));
function toast(msg, type = '', ms = 3200) { const t = h('div', { class: 'toast ' + type, role: 'status' }, type === 'ok' ? icon('check', 16) : type === 'err' ? icon('alert', 16) : null, msg); document.body.append(t); setTimeout(() => t.remove(), ms); }
function copyText(t) { return (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => toast('Copied', 'ok', 1600), () => toast('Select the text and copy it manually')); }
function openLayer(variant, nodes, onClose) {
  const sc = h('div', { class: 'scrim ' + variant, onclick: e => { if (e.target === sc) sc.close(); } }, h('div', { class: 'panel', role: 'dialog', 'aria-modal': 'true' }, nodes));
  sc.close = () => { sc.remove(); if (onClose) onClose(); }; document.body.append(sc); return sc;
}
// fetch wrapper: JSON in/out, bearer token from localStorage, clear errors for offline / server problems
function makeApi(tokenKey, onAuthFail) {
  return async function api(path, opts = {}) {
    const headers = { 'Content-Type': 'application/json' }, t = localStorage.getItem(tokenKey); if (t) headers.Authorization = 'Bearer ' + t;
    let r; try { r = await fetch(path, { ...opts, headers, body: opts.body ? JSON.stringify(opts.body) : undefined }); } catch { const e = new Error('No connection'); e.offline = true; throw e; }
    if (r.status === 401 && onAuthFail && !path.startsWith('/api/auth/login')) onAuthFail();
    const j = r.status === 204 ? {} : await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || 'Request failed (' + r.status + ')'); e.status = r.status; throw e; }
    return j;
  };
}
function countUp(el, to) {
  const from = parseFloat(el.dataset.v || '0'); el.dataset.v = to; if (from === to || matchMedia('(prefers-reduced-motion: reduce)').matches) { el.textContent = to; return; }
  const t0 = performance.now(), d = 500; (function f(t) { const k = Math.min(1, (t - t0) / d); el.textContent = Math.round(from + (to - from) * k); if (k < 1) requestAnimationFrame(f); })(t0);
}
function confetti() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const cols = ['#00c4b4', '#0066cc', '#16a34a', '#f59e0b', '#7c3aed'];
  for (let i = 0; i < 46; i++) { const c = h('i', { class: 'conf', style: `left:${Math.random() * 100}vw;background:${cols[i % 5]};animation-delay:${Math.random() * .5}s;animation-duration:${1.8 + Math.random()}s` }); document.body.append(c); setTimeout(() => c.remove(), 3200); }
}
function downloadBlob(blob, name) { const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove(); }

// Hotline numbers come from the server config (CUSTOMER_HOTLINE / DRIVER_HOTLINE), so they can change without a code change.
const telHref = n => 'tel:' + String(n).replace(/[^\d+]/g, '');
const loadHotlines = () => fetch('/api/config').then(r => r.json()).then(c => c.hotlines || {}).catch(() => ({}));

// ---- customer account (public site) ----
const CUST_KEY = 'sr_cust', custApi = makeApi(CUST_KEY, () => custSignOut(true));
const custSignedIn = () => { try { return !!localStorage.getItem(CUST_KEY); } catch { return false; } };
const custName = () => { try { return localStorage.getItem(CUST_KEY + '_name') || ''; } catch { return ''; } };
function custSignIn(token, name) { try { localStorage.setItem(CUST_KEY, token); localStorage.setItem(CUST_KEY + '_name', name || ''); } catch { /* storage blocked */ } }
function custSignOut() { try { localStorage.removeItem(CUST_KEY); localStorage.removeItem(CUST_KEY + '_name'); } catch { /* storage blocked */ } }
