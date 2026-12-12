const $ = (s, r = document) => r.querySelector(s);
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, ''); else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const k of kids.flat()) { if (k == null || k === false) continue; e.append(k.nodeType ? k : document.createTextNode(String(k))); }
  return e;
}
const STATUS = { pending: 'Pending', out_for_delivery: 'Out for delivery', delivered: 'Delivered', failed: 'Failed' };
const hm = ms => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
function toast(msg, ms = 3000) { const t = h('div', { class: 'toast' }, msg); document.body.append(t); setTimeout(() => t.remove(), ms); }
function makeApi(tokenKey, onAuthFail) {
  return async function api(path, opts = {}) {
    const headers = { 'Content-Type': 'application/json' }, t = localStorage.getItem(tokenKey);
    if (t) headers.Authorization = 'Bearer ' + t;
    const r = await fetch(path, { ...opts, headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
    if (r.status === 401 && onAuthFail) onAuthFail();
    const j = r.status === 204 ? {} : await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || 'HTTP ' + r.status); e.status = r.status; throw e; }
    return j;
  };
}
function modal(...content) {
  const o = h('div', { class: 'overlay', onclick: e => { if (e.target === o) o.remove(); } }, h('div', { class: 'sheet' }, content));
  document.body.append(o); return o;
}
