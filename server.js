'use strict';
const express = require('express'), crypto = require('crypto'), path = require('path'), fs = require('fs');
const store = require('./lib/store');
const seed = require('./lib/seed');
const { parseCSV } = require('./lib/csv');

const PORT = process.env.PORT || 3000;
const TZ = process.env.TZ_NAME || 'Asia/Seoul';
const DISPATCHER_PASSWORD = process.env.DISPATCHER_PASSWORD || 'dispatch123';
const RANK = { pending: 0, out_for_delivery: 1, delivered: 2, failed: 2 };
const FAIL_REASONS = ['Customer absent', 'Wrong address', 'Refused', 'Access problem', 'Damaged parcel', 'Other'];

const fmtDate = (ms = Date.now()) => new Date(ms).toLocaleDateString('en-CA', { timeZone: TZ });
const fmtHM = (ms = Date.now()) => new Date(ms).toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const nowMin = () => { const [h, m] = fmtHM().split(':').map(Number); return h * 60 + m; };
const isFinal = s => s.status === 'delivered' || s.status === 'failed';
const isDelayed = s => !isFinal(s) && !!s.due && (s.date < fmtDate() || (s.date === fmtDate() && fmtHM() > s.due));
const clean = (v, n = 200) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

const db = store.init(() => seed.build(fmtDate(), nowMin()));
db.lastSeen = db.lastSeen || {};
// Demo convenience: after a restart on a new day (Render free plan sleeps and restarts), load a fresh demo day. Set DEMO_SEED=off in real use.
if (process.env.DEMO_SEED !== 'off' && !db.stops.some(s => s.date === fmtDate())) { seed.addDemoDay(db, fmtDate(), nowMin()); store.save(); }
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));
app.get('/health', (req, res) => res.json({ ok: true, time: new Date().toISOString(), stops: db.stops.length }));

// ---------- auth ----------
function auth(role) {
  return (req, res, next) => {
    const t = (req.headers.authorization || '').replace(/^Bearer /, '') || req.query.token;
    const s = t && db.sessions[t];
    if (!s || (role && role !== 'any' && s.role !== role)) return res.status(401).json({ error: 'unauthorized' });
    req.session = s; next();
  };
}
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
app.get('/api/drivers', (req, res) => res.json(db.drivers.map(d => ({ id: d.id, name: d.name }))));
app.post('/api/login', (req, res) => {
  const { role, password, driverId, pin } = req.body || {};
  let session = null;
  if (role === 'dispatcher' && safeEq(password || '', DISPATCHER_PASSWORD)) session = { role: 'dispatcher' };
  if (role === 'driver') { const d = db.drivers.find(x => x.id === driverId); if (d && safeEq(pin || '', d.pin)) session = { role: 'driver', driverId: d.id, name: d.name }; }
  if (!session) return res.status(401).json({ error: 'Wrong credentials' });
  const token = crypto.randomBytes(18).toString('base64url');
  db.sessions[token] = { ...session, at: Date.now() }; store.save();
  res.json({ token, ...session });
});

// ---------- live push (SSE) ----------
const clients = new Set();
app.get('/api/stream', auth('dispatcher'), (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders(); res.write('retry: 3000\n\n'); clients.add(res);
  req.on('close', () => clients.delete(res));
});
const broadcast = () => { for (const c of clients) c.write('data: ' + Date.now() + '\n\n'); };
setInterval(() => { for (const c of clients) c.write(': hb\n\n'); }, 15000).unref();

// ---------- notifications (simulated SMS + email, exactly once per stop+status) ----------
function notify(stop, status, base) {
  const key = stop.id + ':' + status;
  if (db.notifKeys[key]) return;
  db.notifKeys[key] = 1;
  const first = stop.customer.split(' ')[0], link = base + '/t/' + stop.token;
  const text = {
    pending: `Hi ${first}, your ${stop.shop} parcel is scheduled for delivery on ${stop.date}. Track it: ${link}`,
    out_for_delivery: `Hi ${first}, your ${stop.shop} parcel is out for delivery${stop.due ? ' (expected by ' + stop.due + ')' : ''}. Track it: ${link}`,
    delivered: `Hi ${first}, your ${stop.shop} parcel was delivered at ${fmtHM(stop.statusAt)}. Thank you! ${link}`,
    failed: `Hi ${first}, we could not deliver your ${stop.shop} parcel (${stop.failReason || 'delivery problem'}). We will contact you to reschedule. ${link}`
  }[status];
  const now = Date.now();
  if (stop.phone) db.notifs.push({ id: 'N' + (db.notifs.length + 1), stopId: stop.id, date: stop.date, status, channel: 'sms', to: stop.phone, body: text, at: now });
  if (stop.email) db.notifs.push({ id: 'N' + (db.notifs.length + 1), stopId: stop.id, date: stop.date, status, channel: 'email', to: stop.email, body: text, at: now });
}
const baseUrl = req => process.env.PUBLIC_URL || (req.headers['x-forwarded-proto'] || req.protocol) + '://' + req.headers.host;

// ---------- views ----------
const view = s => ({ id: s.id, date: s.date, shop: s.shop, orderRef: s.orderRef, customer: s.customer, phone: s.phone, email: s.email, address: s.address,
  parcel: s.parcel, driverId: s.driverId, due: s.due, token: s.token, status: s.status, statusAt: s.statusAt, failReason: s.failReason || '',
  note: s.note || '', hasPhoto: !!s.hasPhoto, delayed: isDelayed(s), history: s.history });
const counter = date => (db.counters[date] = db.counters[date] || { dupEvents: 0, lateEvents: 0 });

app.get('/api/board', auth('dispatcher'), (req, res) => {
  const date = clean(req.query.date, 10) || fmtDate();
  res.json({ now: Date.now(), today: fmtDate(), date, drivers: db.drivers.map(d => ({ id: d.id, name: d.name, lastSeen: db.lastSeen[d.id] || null })), stops: db.stops.filter(s => s.date === date).map(view), failReasons: FAIL_REASONS });
});
app.get('/api/my/stops', auth('driver'), (req, res) => {
  db.lastSeen[req.session.driverId] = Date.now();
  const date = clean(req.query.date, 10) || fmtDate();
  res.json({ now: Date.now(), date, driver: req.session.name, failReasons: FAIL_REASONS, stops: db.stops.filter(s => s.driverId === req.session.driverId && s.date === date).map(view) });
});

// ---------- manifest import (idempotent: same shop+orderRef+date never duplicates) ----------
const pick = (o, keys) => { for (const k of keys) if (o[k]) return o[k]; return ''; };
function normDue(v) { const m = String(v || '').match(/(\d{1,2}):(\d{2})/g); if (!m) return ''; const [h, mi] = m[m.length - 1].split(':'); return h.padStart(2, '0') + ':' + mi; }
app.post('/api/manifest', auth('dispatcher'), (req, res) => {
  const body = req.body || {};
  const rows = Array.isArray(body.rows) ? body.rows : parseCSV(body.csv);
  const base = baseUrl(req); let added = 0, skipped = 0; const errors = [];
  const load = id => db.stops.filter(s => s.driverId === id && !isFinal(s)).length;
  rows.forEach((r, i) => {
    const o = {}; for (const k of Object.keys(r)) o[k.toLowerCase().replace(/[^a-z0-9]/g, '')] = r[k];
    const shop = clean(pick(o, ['shop', 'partner', 'store'])), orderRef = clean(pick(o, ['orderref', 'order', 'orderid', 'ref']));
    const customer = clean(pick(o, ['customer', 'customername', 'name'])), address = clean(pick(o, ['address', 'deliveryaddress']));
    const date = clean(pick(o, ['date', 'deliverydate'])) || fmtDate();
    if (!shop || !orderRef || !customer || !address) { errors.push(`Row ${i + 2}: shop, order_ref, customer and address are required`); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { errors.push(`Row ${i + 2}: date must be YYYY-MM-DD`); return; }
    if (db.stops.some(s => s.shop === shop && s.orderRef === orderRef && s.date === date)) { skipped++; return; }
    const wanted = clean(pick(o, ['driver', 'drivername'])).toLowerCase();
    let d = db.drivers.find(x => x.name.toLowerCase() === wanted || x.id.toLowerCase() === wanted);
    if (!d) d = db.drivers.slice().sort((a, b) => load(a.id) - load(b.id))[0];
    const stop = { id: 'S' + (++db.seq), date, shop, orderRef, customer, phone: clean(pick(o, ['phone', 'mobile']), 30), email: clean(pick(o, ['email'])),
      address, parcel: clean(pick(o, ['parcel', 'item', 'description'])), driverId: d.id, driverIds: [d.id], due: normDue(pick(o, ['due', 'window', 'eta', 'deliveryby'])),
      token: crypto.randomBytes(8).toString('base64url'), status: 'pending', statusAt: 0, history: [] };
    db.stops.push(stop); notify(stop, 'pending', base); added++;
  });
  store.save(); broadcast();
  res.json({ added, skipped, errors });
});

// ---------- status events: idempotent + order-safe ----------
app.post('/api/events', auth('any'), (req, res) => {
  const b = req.body || {};
  const eventId = clean(b.eventId, 80), status = clean(b.status, 30), stop = db.stops.find(s => s.id === b.stopId);
  if (!eventId || !stop || !(status in RANK) || status === 'pending') return res.status(400).json({ error: 'invalid event' });
  if (req.session.role === 'driver' && !(stop.driverIds || [stop.driverId]).includes(req.session.driverId)) return res.status(403).json({ error: 'not your stop' });
  const c = counter(stop.date);
  if (req.session.driverId) db.lastSeen[req.session.driverId] = Date.now();
  if (db.events[eventId]) { c.dupEvents++; store.save(); return res.json({ ok: true, duplicate: true, stop: view(stop) }); }
  const now = Date.now();
  let at = Number(b.at) || now; if (at > now + 60000) at = now;
  db.events[eventId] = { stopId: stop.id, status, at, ts: now };
  let applied = false;
  const newer = at >= (stop.statusAt || 0), ok = RANK[status] >= RANK[stop.status];
  if (newer && ok && !(RANK[stop.status] === 2 && RANK[status] < 2)) {
    applied = true; stop.status = status; stop.statusAt = at;
    if (status === 'out_for_delivery') stop.outAt = at;
    stop.failReason = status === 'failed' ? (FAIL_REASONS.includes(b.reason) ? b.reason : 'Other') : '';
    stop.note = clean(b.note, 300);
    if (typeof b.photo === 'string' && b.photo.startsWith('data:image/jpeg;base64,') && b.photo.length < 450000) { store.savePhoto(stop.id, b.photo); stop.hasPhoto = true; }
    stop.history.push({ status, at, note: stop.note, reason: stop.failReason, by: req.session.name || req.session.role });
    notify(stop, status, baseUrl(req));
    trackCache.delete(stop.token);
  } else { c.lateEvents++; stop.history.push({ status: 'ignored_late:' + status, at, note: 'Arrived out of order, not applied', by: req.session.name || req.session.role }); }
  store.save(); if (applied) broadcast();
  res.json({ ok: true, applied, duplicate: false, stop: view(stop) });
});

app.post('/api/stops/:id/assign', auth('dispatcher'), (req, res) => {
  const stop = db.stops.find(s => s.id === req.params.id), d = db.drivers.find(x => x.id === (req.body || {}).driverId);
  if (!stop || !d) return res.status(400).json({ error: 'invalid' });
  if (isFinal(stop)) return res.status(409).json({ error: 'Stop already closed' });
  stop.driverId = d.id; if (!stop.driverIds.includes(d.id)) stop.driverIds.push(d.id);
  stop.history.push({ status: 'reassigned', at: Date.now(), note: 'Assigned to ' + d.name, by: 'dispatcher' });
  store.save(); broadcast(); res.json({ ok: true, stop: view(stop) });
});
app.get('/api/photo/:id', auth('dispatcher'), (req, res) => {
  const p = store.photoPath(String(req.params.id).replace(/[^A-Za-z0-9]/g, ''));
  fs.existsSync(p) ? res.sendFile(p) : res.status(404).end();
});
app.get('/api/notifications', auth('dispatcher'), (req, res) => {
  const date = clean(req.query.date, 10) || fmtDate();
  res.json(db.notifs.filter(n => n.date === date).slice(-300).reverse());
});

// ---------- public tracking (no login, cached, tiny payload) ----------
const trackCache = new Map();
const STEPS = ['pending', 'out_for_delivery', 'final'];
app.get('/api/track/:token', (req, res) => {
  const tk = String(req.params.token).slice(0, 40);
  let hit = trackCache.get(tk);
  if (!hit || Date.now() - hit.at > 10000) {
    const s = db.stops.find(x => x.token === tk);
    let body = null;
    if (s) {
      const num = x => parseInt(x.id.slice(1), 10), drv = db.drivers.find(d => d.id === s.driverId);
      const ahead = isFinal(s) ? null : db.stops.filter(x => x.driverId === s.driverId && x.date === s.date && !isFinal(x) && x.id !== s.id &&
        ((x.due || '99') < (s.due || '99') || ((x.due || '99') === (s.due || '99') && num(x) < num(s)))).length;
      body = JSON.stringify({ shop: s.shop, orderRef: s.orderRef, parcel: s.parcel, customer: s.customer.split(' ')[0], date: s.date, due: s.due, status: s.status,
        failReason: s.failReason || '', delayed: isDelayed(s), updatedAt: s.statusAt || null, ahead, driver: s.status === 'out_for_delivery' && drv ? drv.name.split(' ')[0] : '',
        proof: s.status === 'delivered' && !!(s.hasPhoto || s.note), timeline: s.history.filter(h => RANK[h.status] !== undefined).map(h => ({ status: h.status, at: h.at })) });
    }
    hit = { at: Date.now(), body, etag: body ? '"' + crypto.createHash('md5').update(body).digest('hex').slice(0, 16) + '"' : null };
    if (trackCache.size > 5000) trackCache.clear();
    trackCache.set(tk, hit);
  }
  if (!hit.body) return res.status(404).json({ error: 'Tracking link not found' });
  res.set({ 'Cache-Control': 'public, max-age=5', ETag: hit.etag, 'Content-Type': 'application/json' });
  if (req.headers['if-none-match'] === hit.etag) return res.status(304).end();
  res.send(hit.body);
});
app.get('/t/:token', (req, res) => res.sendFile(path.join(__dirname, 'public', 'parcel.html')));

// customers without the link can find their parcel with order number + last 4 digits of the phone (rate limited)
const lookupHits = new Map();
app.post('/api/lookup', (req, res) => {
  const now = Date.now(), hits = (lookupHits.get(req.ip) || []).filter(t => now - t < 600000);
  if (hits.length >= 20) return res.status(429).json({ error: 'Too many attempts. Please try again in a few minutes.' });
  hits.push(now); lookupHits.set(req.ip, hits); if (lookupHits.size > 5000) lookupHits.clear();
  const ref = clean((req.body || {}).ref, 60).toLowerCase(), p4 = String((req.body || {}).phone4 || '').replace(/\D/g, '');
  if (!ref || p4.length !== 4) return res.status(400).json({ error: 'Enter your order number and the last 4 digits of your phone number.' });
  const hit = db.stops.filter(s => s.orderRef.toLowerCase() === ref && String(s.phone || '').replace(/\D/g, '').endsWith(p4)).sort((a, b) => b.date.localeCompare(a.date))[0];
  if (!hit) return res.status(404).json({ error: 'We could not find a parcel with those details. Please check the order number and phone digits.' });
  res.json({ token: hit.token });
});
app.get('/api/demo-links', (req, res) => {
  if (process.env.DEMO_SEED === 'off') return res.json([]);
  res.json(db.stops.filter(s => s.date === fmtDate()).slice(0, 3).map(s => ({ ref: s.orderRef, phone4: String(s.phone).replace(/\D/g, '').slice(-4) })));
});

// ---------- daily report ----------
function buildReport(date) {
  const ss = db.stops.filter(s => s.date === date), del = ss.filter(s => s.status === 'delivered'), fail = ss.filter(s => s.status === 'failed');
  const onTime = del.filter(s => !s.due || fmtHM(s.statusAt) <= s.due).length;
  const mins = del.filter(s => s.outAt).map(s => (s.statusAt - s.outAt) / 60000);
  const reasons = {}; fail.forEach(s => { reasons[s.failReason] = (reasons[s.failReason] || 0) + 1; });
  const nots = db.notifs.filter(n => n.date === date), seen = new Map(); let dupNotifs = 0;
  nots.forEach(n => { const k = n.stopId + n.status + n.channel; if (seen.has(k)) dupNotifs++; seen.set(k, 1); });
  const byHour = {}; del.concat(fail).forEach(s => { const hr = fmtHM(s.statusAt).slice(0, 2); byHour[hr] = byHour[hr] || { delivered: 0, failed: 0 }; byHour[hr][s.status]++; });
  const pct = (a, b) => b ? Math.round(a * 1000 / b) / 10 : null;
  return { date, total: ss.length, delivered: del.length, failed: fail.length, open: ss.length - del.length - fail.length, delayedOpen: ss.filter(isDelayed).length,
    deliveryRate: pct(del.length, del.length + fail.length), onTimeRate: pct(onTime, del.length), completion: pct(del.length + fail.length, ss.length),
    avgMinutesOutToDelivered: mins.length ? Math.round(mins.reduce((a, b) => a + b, 0) / mins.length) : null,
    drivers: db.drivers.map(d => { const m = ss.filter(s => s.driverId === d.id), dd = m.filter(s => s.status === 'delivered'), ff = m.filter(s => s.status === 'failed');
      return { id: d.id, name: d.name, total: m.length, delivered: dd.length, failed: ff.length, open: m.length - dd.length - ff.length, onTime: dd.filter(s => !s.due || fmtHM(s.statusAt) <= s.due).length }; }),
    failReasons: reasons, byHour,
    reliability: { notificationsSent: nots.length, duplicateNotifications: dupNotifs, duplicateEventsSuppressed: counter(date).dupEvents, lateEventsIgnored: counter(date).lateEvents } };
}
app.get('/api/report', auth('dispatcher'), (req, res) => res.json(buildReport(clean(req.query.date, 10) || fmtDate())));
app.get('/api/report.csv', auth('dispatcher'), (req, res) => {
  const date = clean(req.query.date, 10) || fmtDate();
  const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const lines = [['date', 'order_ref', 'shop', 'customer', 'driver', 'due', 'status', 'status_time', 'fail_reason', 'note'].join(',')];
  db.stops.filter(s => s.date === date).forEach(s => lines.push([date, s.orderRef, s.shop, s.customer, (db.drivers.find(d => d.id === s.driverId) || {}).name, s.due, s.status, s.statusAt ? fmtHM(s.statusAt) : '', s.failReason, s.note].map(q).join(',')));
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="swiftroute-report-${date}.csv"` }).send(lines.join('\n'));
});

app.post('/api/admin/reseed', auth('dispatcher'), (req, res) => {
  const keep = db.sessions; for (const k of Object.keys(db)) delete db[k];
  Object.assign(db, seed.build(fmtDate(), nowMin())); db.sessions = keep; store.clearPhotos(); trackCache.clear(); store.save(); broadcast();
  res.json({ ok: true, stops: db.stops.length });
});

app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));
app.use((req, res) => res.status(404).json({ error: 'Not found' }));
app.listen(PORT, () => console.log(`SwiftRoute listening on :${PORT} (tz ${TZ})`));
