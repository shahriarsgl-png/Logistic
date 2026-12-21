'use strict';
const express = require('express');
const crypto = require('crypto');
const path = require('path');
const db = require('./lib/db');
const svc = require('./lib/service');
const seed = require('./lib/seed');
const auth = require('./lib/auth');
const rates = require('./lib/rates');
const bookings = require('./lib/bookings');
const intl = require('./lib/international');
const bulk = require('./lib/bulk');
const staff = require('./lib/staff');
const portal = require('./lib/portal');
const location = require('./lib/location');
const customers = require('./lib/customers');
const { STATUSES, LABEL, FAIL_REASONS } = require('./lib/status');
const { dateStr } = require('./lib/time');

const PROD = process.env.NODE_ENV === 'production';
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.DISPATCHER_PASSWORD || process.env.ADMIN_PASSWORD || (PROD ? '' : 'admin123');
const PUBLIC = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');
const baseUrl = req => PUBLIC || (req.headers['x-forwarded-proto'] || req.protocol) + '://' + req.headers.host;
const ah = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const SCOPES = ['all', 'real', 'sample'];
const scopeOf = q => (SCOPES.includes(q) ? q : 'all');
const dateOf = q => (/^\d{4}-\d{2}-\d{2}$/.test(String(q)) ? String(q) : q === 'all' ? 'all' : dateStr());

function createApp() {
  const app = express();
  app.set('trust proxy', 1); app.disable('x-powered-by');

  app.use((req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Opener-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(self), microphone=(), geolocation=(self)',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://tile.openstreetmap.org; connect-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" });
    if (req.secure) res.set('Strict-Transport-Security', 'max-age=15552000');
    if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
    next();
  });
  app.use((req, res, next) => express.json({ limit: req.path === '/api/admin/manifest' || req.path === '/api/bulk/preview' ? '4mb' : '1mb' })(req, res, next));

  app.get('/health', ah(async (req, res) => { await db.query('SELECT 1'); res.json({ ok: true, time: new Date().toISOString() }); }));
  app.get('/api/config', (req, res) => res.json({ statuses: STATUSES, labels: LABEL, failReasons: FAIL_REASONS, today: dateStr(), hotlines: { customer: (process.env.CUSTOMER_HOTLINE || '').slice(0, 30), driver: (process.env.DRIVER_HOTLINE || '').slice(0, 30) } }));

  // ----- auth -----
  const loginLimit = auth.limiter(10, 10 * 60 * 1000);
  app.get('/api/auth/drivers', ah(async (req, res) => res.json((await db.query('SELECT id, name FROM drivers WHERE active ORDER BY name')).rows)));
  app.post('/api/auth/login', ah(async (req, res) => {
    const b = req.body || {}, key = req.ip + ':' + (b.role || '') + ':' + (b.driverId || b.username || '');
    if (!loginLimit(key)) return res.status(429).json({ error: 'Too many attempts. Please wait a few minutes and try again.' });
    if (b.role === 'admin') {
      if (ADMIN_PASSWORD && auth.safeEq(b.username || '', ADMIN_USER) && auth.safeEq(b.password || '', ADMIN_PASSWORD)) return res.json({ token: auth.sign({ r: 'admin', n: ADMIN_USER, role: 'admin' }), role: 'admin', name: ADMIN_USER });
      const sp = await staff.login(b.username, b.password); if (sp) return res.json({ token: auth.sign(sp), role: sp.role, name: sp.n });
    } else if (b.role === 'driver') {
      const d = (await db.query('SELECT id, name, pin_hash FROM drivers WHERE id = $1 AND active', [parseInt(b.driverId, 10) || 0])).rows[0];
      if (d && auth.checkPin(b.pin || '', d.pin_hash)) return res.json({ token: auth.sign({ r: 'driver', d: d.id, n: d.name }), role: 'driver', name: d.name, driverId: d.id });
    }
    res.status(401).json({ error: 'Wrong username, password or PIN' });
  }));

  // ----- public: customer tracking (no login) -----
  const cache = new Map();
  svc.bus.on('change', () => cache.clear());
  const rateLimit = auth.limiter(30, 10 * 60 * 1000);
  const limited = (req, res, next) => (rateLimit(req.ip) ? next() : res.status(429).json({ error: 'Too many requests. Please wait a few minutes.' }));
  app.post('/api/track/:token/rate', limited, ah(async (req, res) => res.json(await svc.rate(req.params.token, req.body.rating, req.body.comment))));
  app.post('/api/track/:token/prefs', limited, ah(async (req, res) => res.json(await svc.setNotifyPref(req.params.token, req.body.pref))));
  app.get('/api/track/:token', ah(async (req, res) => {
    const tk = String(req.params.token).slice(0, 60); let hit = cache.get(tk);
    if (!hit || Date.now() - hit.at > 5000) {
      const data = await svc.publicTrack(tk), body = data ? JSON.stringify(data) : null;
      hit = { at: Date.now(), body, etag: body ? '"' + crypto.createHash('sha1').update(body).digest('hex').slice(0, 16) + '"' : null };
      if (cache.size > 5000) cache.clear(); cache.set(tk, hit);
    }
    if (!hit.body) return res.status(404).json({ error: 'Tracking link not found' });
    res.set({ 'Cache-Control': 'public, max-age=3', ETag: hit.etag, 'Content-Type': 'application/json' });
    if (req.headers['if-none-match'] === hit.etag) return res.status(304).end();
    res.send(hit.body);
  }));
  const lookupLimit = auth.limiter(20, 10 * 60 * 1000);
  app.post('/api/lookup', ah(async (req, res) => {
    if (!lookupLimit(req.ip)) return res.status(429).json({ error: 'Too many attempts. Please try again in a few minutes.' });
    res.json({ token: await svc.lookup((req.body || {}).tracking, (req.body || {}).phone4) });
  }));
  // Lists real photos dropped into public/img/photos so the pages only request files that exist (no 404s).
  app.get('/api/photos', (req, res) => { let list = []; try { list = require('fs').readdirSync(path.join(__dirname, 'public', 'img', 'photos')).filter(f => /\.(jpe?g|webp|png)$/i.test(f)); } catch { /* folder missing */ } res.set('Cache-Control', 'no-cache').json(list); });
  app.get('/api/public-stats', ah(async (req, res) => res.json(await svc.publicStats())));
  const quoteLimit = auth.limiter(60, 10 * 60 * 1000);
  app.get('/api/rates/meta', ah(async (req, res) => res.json(await rates.publicMeta())));
  app.post('/api/rates/quote', ah(async (req, res) => { if (!quoteLimit(req.ip)) return res.status(429).json({ error: 'Too many rate requests. Please wait a few minutes.' }); res.json(await rates.quote(req.body, dateStr())); }));
  const optCustomer = req => { const t = auth.verify(auth.bearerOf(req)); return t && t.r === 'customer' ? t.c : null; };
  const cust = auth.need('customer'), custLogin = auth.limiter(process.env.NODE_ENV === 'test' ? 1000 : 10, 10 * 60 * 1000), custReg = auth.limiter(process.env.NODE_ENV === 'test' ? 1000 : 8, 60 * 60 * 1000);
  app.post('/api/customer/register', ah(async (req, res) => { if (!custReg(req.ip)) return res.status(429).json({ error: 'Too many sign-ups from this connection. Please try again later.' }); res.json(await customers.register(req.body)); }));
  app.post('/api/customer/login', ah(async (req, res) => { if (!custLogin(req.ip + ':' + String((req.body || {}).email || '').toLowerCase())) return res.status(429).json({ error: 'Too many attempts. Please wait a few minutes and try again.' }); res.json(await customers.login(req.body)); }));
  app.get('/api/customer/me', cust, ah(async (req, res) => res.json(await customers.getMe(req.user.c))));
  app.put('/api/customer/me', cust, ah(async (req, res) => res.json(await customers.updateMe(req.user.c, req.body))));
  app.post('/api/customer/password', cust, ah(async (req, res) => res.json(await customers.changePassword(req.user.c, req.body))));
  app.get('/api/customer/addresses', cust, ah(async (req, res) => res.json(await customers.listAddresses(req.user.c))));
  app.post('/api/customer/addresses', cust, ah(async (req, res) => res.json(await customers.saveAddress(req.user.c, null, req.body))));
  app.put('/api/customer/addresses/:id', cust, ah(async (req, res) => res.json(await customers.saveAddress(req.user.c, parseInt(req.params.id, 10) || 0, req.body))));
  app.delete('/api/customer/addresses/:id', cust, ah(async (req, res) => res.json(await customers.deleteAddress(req.user.c, parseInt(req.params.id, 10) || 0))));
  app.get('/api/customer/shipments', cust, ah(async (req, res) => res.json(await customers.shipments(req.user.c))));
  app.get('/api/customer/invoices', cust, ah(async (req, res) => res.json(await customers.invoices(req.user.c))));
  app.get('/api/customer/invoices/:id', cust, ah(async (req, res) => res.json(await customers.invoice(req.user.c, parseInt(req.params.id, 10) || 0))));
  const bookLimit = auth.limiter(12, 10 * 60 * 1000);
  app.get('/api/pickup/slots', ah(async (req, res) => res.json(await bookings.slots(String(req.query.date || '')))));
  app.post('/api/bookings', ah(async (req, res) => { if (!bookLimit(req.ip)) return res.status(429).json({ error: 'Too many bookings from this connection. Please wait a few minutes.' }); res.json(await bookings.createBooking(req.body, baseUrl(req), optCustomer(req))); }));
  app.get('/api/demo-links', ah(async (req, res) => {
    const r = await db.query(`SELECT tracking_number, right(regexp_replace(recipient_phone,'\\D','','g'),4) AS p4 FROM parcels WHERE is_sample AND recipient_phone IS NOT NULL ORDER BY id LIMIT 4`);
    res.json(r.rows.map(x => ({ tracking: x.tracking_number, phone4: x.p4 })));
  }));

  // ----- admin / dispatcher -----
  // Role-based access: every admin route needs a staff token plus the right permission for the signed-in role.
  const guard = perm => async (req, res, next) => auth.need('admin')(req, res, async () => {
    try {
      req.user.role = req.user.role || 'admin';
      if (req.user.s) { const live = await staff.current(req.user.s); if (!live) return res.status(401).json({ error: 'Please sign in again' }); req.user.role = live; }
      if (!staff.can(req.user.role, perm)) return res.status(403).json({ error: 'Your role (' + (staff.ROLES[req.user.role] || {}).label + ') does not allow this' });
      next();
    } catch (e) { next(e); }
  });
  const admin = guard('ops'), anyStaff = guard('any'), repG = guard('reports'), ratesG = guard('rates'), invG = guard('invoices'), custG = guard('customers'), staffG = guard('staff');
  const sse = new Set();
  svc.bus.on('change', e => { for (const r of sse) r.write('data: ' + JSON.stringify(e) + '\n\n'); });
  setInterval(() => { for (const r of sse) r.write(': hb\n\n'); }, 15000).unref();
  app.get('/api/admin/stream', (req, res, next) => { req.allowQueryToken = true; next(); }, anyStaff, (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders(); res.write('retry: 3000\n\n'); sse.add(res); req.on('close', () => sse.delete(res));
  });
  app.get('/api/admin/board', anyStaff, ah(async (req, res) => res.json(await svc.board({ date: dateOf(req.query.date), scope: scopeOf(req.query.scope) }))));
  app.get('/api/admin/parcels/:id', admin, ah(async (req, res) => res.json(await svc.parcelDetail(parseInt(req.params.id, 10) || 0))));
  app.get('/api/admin/proofs/:id', admin, ah(async (req, res) => {
    const r = (await db.query('SELECT mime, data FROM proofs WHERE id = $1', [parseInt(req.params.id, 10) || 0])).rows[0];
    if (!r) return res.status(404).json({ error: 'Not found' });
    res.set({ 'Content-Type': r.mime, 'Content-Disposition': 'inline', 'Cache-Control': 'private, max-age=300' }).send(r.data);
  }));
  const actor = req => req.user.n || 'admin';
  app.post('/api/admin/parcels/:id/assign', admin, ah(async (req, res) => res.json(await svc.assign({ parcelId: parseInt(req.params.id, 10) || 0, driverId: parseInt(req.body.driverId, 10), requestId: req.body.requestId, actor: actor(req), base: baseUrl(req) }))));
  app.post('/api/admin/parcels/:id/retry', admin, ah(async (req, res) => res.json(await svc.retry({ parcelId: parseInt(req.params.id, 10) || 0, driverId: parseInt(req.body.driverId, 10) || null, requestId: req.body.requestId, actor: actor(req), base: baseUrl(req) }))));
  app.post('/api/admin/bulk-assign', admin, ah(async (req, res) => res.json({ results: await svc.bulkAssign({ ids: req.body.ids, driverId: parseInt(req.body.driverId, 10) || null, auto: !!req.body.auto, actor: actor(req), base: baseUrl(req) }) })));
  app.post('/api/admin/manifest', admin, ah(async (req, res) => {
    const b = req.body || {}; if (!b.data && b.csv == null && !b.rows) return res.status(400).json({ error: 'Choose a file to import' });
    res.json(await svc.importManifest({ filename: b.filename, data: b.data, csv: b.csv, rows: Array.isArray(b.rows) ? b.rows.slice(0, 1000) : null, shop: b.shop, actor: actor(req), base: baseUrl(req) }));
  }));
  app.get('/api/admin/manifests', admin, ah(async (req, res) => res.json((await db.query('SELECT id, filename, shop, uploaded_by, total_rows, imported_count, duplicate_count, error_count, is_sample, created_at FROM manifests ORDER BY id DESC LIMIT 30')).rows
    .map(m => ({ id: m.id, filename: m.filename, shop: m.shop, by: m.uploaded_by, total: m.total_rows, imported: m.imported_count, duplicates: m.duplicate_count, errors: m.error_count, isSample: m.is_sample, at: new Date(m.created_at).getTime() })))));
  app.get('/api/admin/notifications', admin, ah(async (req, res) => res.json(await svc.notifications({ date: dateOf(req.query.date), scope: scopeOf(req.query.scope), channel: req.query.channel, status: req.query.status, q: req.query.q }))));
  app.post('/api/admin/notifications/read', admin, ah(async (req, res) => res.json(await svc.markRead({ ids: req.body.ids, all: !!req.body.all, scope: scopeOf(req.body.scope) }))));
  app.get('/api/admin/rates/config', ratesG, ah(async (req, res) => res.json(await rates.adminConfig())));
  app.put('/api/admin/rates/settings', ratesG, ah(async (req, res) => res.json(await rates.saveSettings(actor(req), req.body))));
  app.put('/api/admin/rates/services/:code', ratesG, ah(async (req, res) => res.json(await rates.saveService(actor(req), String(req.params.code).slice(0, 30), req.body))));
  app.put('/api/admin/rates/countries/:code', ratesG, ah(async (req, res) => res.json(await rates.saveCountry(actor(req), String(req.params.code).toUpperCase().slice(0, 2), req.body))));
  const T = process.env.NODE_ENV === 'test' ? 100 : 1, bulkPrev = auth.limiter(20 * T, 10 * 60 * 1000), bulkBook = auth.limiter(6 * T, 10 * 60 * 1000);
  app.post('/api/bulk/preview', ah(async (req, res) => { if (!bulkPrev(req.ip)) return res.status(429).json({ error: 'Too many uploads from this connection. Please wait a few minutes.' }); res.json(await bulk.preview(req.body)); }));
  app.post('/api/bulk/book', ah(async (req, res) => { if (!bulkBook(req.ip)) return res.status(429).json({ error: 'Too many bulk bookings from this connection. Please wait a few minutes.' }); res.json(await bulk.createBulk(req.body, baseUrl(req), optCustomer(req))); }));
  app.get('/api/intl/meta', (req, res) => res.json({ contentTypes: intl.CONTENT_TYPES, incoterms: intl.INCOTERMS, restricted: ['Weapons, firearms and ammunition', 'Explosives, fireworks and flammable liquids or aerosols', 'Loose or damaged lithium batteries', 'Illegal drugs and controlled substances', 'Cash, banknotes and counterfeit goods', 'Live animals and human remains', 'Radioactive, toxic or poisonous materials'] }));
  app.get('/api/admin/me', anyStaff, (req, res) => res.json({ name: req.user.n, role: req.user.role, label: staff.ROLES[req.user.role].label, perms: staff.ROLES[req.user.role].perms }));
  app.get('/api/admin/staff', staffG, ah(async (req, res) => res.json({ staff: await staff.list(), roles: Object.entries(staff.ROLES).map(([k, v]) => ({ code: k, label: v.label, desc: v.desc })) })));
  app.post('/api/admin/staff', staffG, ah(async (req, res) => res.json(await staff.create(req.body))));
  app.put('/api/admin/staff/:id', staffG, ah(async (req, res) => res.json(await staff.update(parseInt(req.params.id, 10) || 0, req.body, req.user.s || -1))));
  app.get('/api/admin/invoices', invG, ah(async (req, res) => res.json(await staff.invoices({ status: req.query.status, q: req.query.q }))));
  app.get('/api/admin/invoices/:id', invG, ah(async (req, res) => res.json(await staff.invoiceFull(parseInt(req.params.id, 10) || 0))));
  app.post('/api/admin/invoices/:id/paid', invG, ah(async (req, res) => res.json(await staff.setPaid(parseInt(req.params.id, 10) || 0, req.body, actor(req)))));
  app.get('/api/admin/customers', custG, ah(async (req, res) => res.json({ customers: await staff.customers({ q: req.query.q }) })));
  app.get('/api/admin/international', admin, ah(async (req, res) => res.json(await intl.list({ stage: req.query.stage }))));
  app.post('/api/admin/parcels/:id/milestone', admin, ah(async (req, res) => res.json(await intl.milestone(parseInt(req.params.id, 10) || 0, req.body, actor(req), baseUrl(req)))));
  app.get('/api/admin/pickups', admin, ah(async (req, res) => res.json(await bookings.listPickups({ status: req.query.status, date: req.query.date }))));
  app.get('/api/admin/pickups/:id', admin, ah(async (req, res) => res.json(await bookings.pickupDetail(parseInt(req.params.id, 10) || 0))));
  app.post('/api/admin/pickups/:id/action', admin, ah(async (req, res) => res.json(await bookings.pickupAction(parseInt(req.params.id, 10) || 0, req.body, actor(req), baseUrl(req)))));
  app.get('/api/admin/report', repG, ah(async (req, res) => res.json(await svc.report({ date: dateOf(req.query.date) === 'all' ? dateStr() : dateOf(req.query.date), scope: scopeOf(req.query.scope) }))));
  app.get('/api/admin/report.csv', repG, ah(async (req, res) => {
    const d = dateOf(req.query.date) === 'all' ? dateStr() : dateOf(req.query.date);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="swiftroute-report-${d}.csv"` }).send(await svc.reportCsv({ date: d, scope: scopeOf(req.query.scope) }));
  }));
  app.post('/api/admin/drivers', admin, ah(async (req, res) => res.json(await svc.createDriver(req.body || {}))));
  app.post('/api/admin/sample', admin, ah(async (req, res) => {
    if (req.body.action === 'clear') return res.json(await seed.clearSample());
    if (req.body.action === 'load') return res.json(await seed.seedSample(baseUrl(req)));
    res.status(400).json({ error: 'Unknown action' });
  }));

  // ----- driver -----
  const driver = auth.need('driver');
  const me = req => ({ id: req.user.d, name: req.user.n });
  app.get('/api/driver/parcels', driver, ah(async (req, res) => res.json({ now: Date.now(), today: dateStr(), driver: req.user.n, failReasons: FAIL_REASONS, parcels: await svc.driverParcels(req.user.d, dateOf(req.query.date) === 'all' ? dateStr() : dateOf(req.query.date)) })));
  // ----- staff portal: admins/dispatchers and drivers share one sign-in page and one orders view -----
  const portalAuth = (req, res, next) => { const t = auth.verify(auth.bearerOf(req)); if (t && t.r === 'driver') { req.user = t; return next(); } return admin(req, res, next); };
  app.get('/api/portal/orders', portalAuth, ah(async (req, res) => res.json({ name: req.user.n, ...(await portal.orders(req.user.r === 'driver' ? 'driver' : 'admin', req.user.d)) })));
  app.get('/api/portal/proofs/:id', portalAuth, ah(async (req, res) => { const r = await portal.proof(parseInt(req.params.id, 10) || 0, req.user.r === 'driver' ? 'driver' : 'admin', req.user.d); res.set({ 'Content-Type': r.mime, 'Content-Disposition': 'inline', 'Cache-Control': 'private, max-age=300' }).send(r.data); }));
  // Live location: the driver opts in on the driver app; only the latest point is stored.
  const locLimit = (() => { const m = new Map(); return (req, res, next) => { const k = req.user.d, t = Date.now(), v = (m.get(k) || []).filter(x => t - x < 60000); if (v.length >= 12) return res.status(429).json({ error: 'Too many location updates' }); v.push(t); m.set(k, v); next(); }; })();
  app.post('/api/driver/location', driver, locLimit, ah(async (req, res) => res.json(req.body && req.body.stop ? await location.clear(req.user.d) : await location.set(req.user.d, req.body))));
  app.get('/api/driver/pickups', driver, ah(async (req, res) => res.json({ failReasons: bookings.FAIL_REASONS, pickups: await bookings.driverPickups(req.user.d) })));
  app.post('/api/driver/pickups/:id', driver, ah(async (req, res) => res.json(await bookings.driverPickupAction(me(req), parseInt(req.params.id, 10) || 0, req.body, baseUrl(req)))));
  app.post('/api/driver/events', driver, ah(async (req, res) => res.json(await svc.driverEvent(me(req), req.body, baseUrl(req)))));

  // ----- pages -----
  const page = f => (req, res) => res.sendFile(path.join(__dirname, 'public', f));
  app.get(['/dispatcher', '/admin'], page('admin.html'));
  app.get('/t/:token', page('parcel.html'));
  for (const f of ['rates', 'services', 'domestic', 'international', 'business', 'ship', 'bulk', 'account', 'invoice', 'portal']) app.get('/' + f, page(f + '.html'));
  app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'], maxAge: '5m' }));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
  app.use((req, res) => res.status(404).sendFile(path.join(__dirname, 'public', '404.html')));
  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'The request is too large' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid request body' });
    if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
    console.error(err); res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
  });
  return app;
}

async function main() {
  if (PROD && !ADMIN_PASSWORD) console.warn('DISPATCHER_PASSWORD is not set: admin login is disabled');
  const applied = await db.migrate(); if (applied.length) console.log('Migrations applied:', applied.join(', '));
  await seed.bootData(PUBLIC || 'http://localhost:' + (process.env.PORT || 3000));
  const port = process.env.PORT || 3000, base = PUBLIC || 'http://localhost:' + port;
  setInterval(() => svc.alertDelays(base).catch(e => console.error('delay alert failed', e.message)), 5 * 60e3).unref();
  createApp().listen(port, () => console.log(`SwiftRoute Logistic listening on :${port}`));
}
if (require.main === module) main().catch(e => { console.error('Startup failed:', e.message); process.exit(1); });
module.exports = { createApp };
