'use strict';
const crypto = require('crypto');
const { EventEmitter } = require('events');
const db = require('./db');
const { STATUSES, LABEL, NEXT, RANK, FAIL_REASONS, isFinal } = require('./status');
const notify = require('./notify');
const { TZ, dateStr, hm } = require('./time');
const { readTable, validateRows, canonicalize } = require('./manifest');
const { hashPin } = require('./auth');

const bus = new EventEmitter();
const http = (status, message) => Object.assign(new Error(message), { status });
const clean = (v, n = 300) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const uid = () => crypto.randomUUID();
const ms = d => (d ? new Date(d).getTime() : null);
const isDelayed = p => !isFinal(p.status) && !!p.due_time && (p.delivery_date < dateStr() || (p.delivery_date === dateStr() && hm() > p.due_time));
const PARCEL_SQL = 'SELECT p.*, d.name AS driver_name FROM parcels p LEFT JOIN drivers d ON d.id = p.driver_id';

function view(p) {
  return { id: p.id, trackingNumber: p.tracking_number, token: p.token, shop: p.shop, orderRef: p.order_ref, recipient: p.recipient_name, phone: p.recipient_phone, email: p.recipient_email,
    address: p.address, description: p.description, weightKg: p.weight_kg, date: p.delivery_date, due: p.due_time, driverId: p.driver_id, driverName: p.driver_name || null,
    status: p.status, statusLabel: LABEL[p.status], statusAt: ms(p.status_at), attempt: p.attempt, failureReason: p.failure_reason, note: p.delivery_note, hasProof: p.has_proof,
    isSample: p.is_sample, delayed: isDelayed(p), createdAt: ms(p.created_at), rating: p.rating || null, ratingComment: p.rating_comment || null, notifyPref: p.notify_pref, priority: p.priority || 'standard',
    source: p.source || 'manifest', pickupId: p.pickup_id || null, serviceCode: p.service_code || null, quoteTotal: p.quote_total, quoteCurrency: p.quote_currency, senderName: p.sender_name || null, senderPhone: p.sender_phone || null, originCity: p.origin_city || null, destCity: p.dest_city || null, shipmentType: p.shipment_type || null, intlStage: p.intl_stage || null, originCountry: p.origin_country || null, destCountry: p.dest_country || null };
}
const eventView = e => ({ id: e.id, eventId: e.event_id, kind: e.kind, status: e.status, statusLabel: LABEL[e.status] || null, from: e.from_status, attempt: e.attempt, at: ms(e.occurred_at),
  receivedAt: ms(e.received_at), actor: e.actor, note: e.note, reason: e.reason, applied: e.applied, detail: e.detail });
const PK_LABEL = { requested: 'Requested', confirmed: 'Confirmed', assigned: 'Assigned', enroute: 'Driver en route', picked_up: 'Picked up', failed: 'Failed pickup', rescheduled: 'Rescheduled' };
const changed = (what, id) => bus.emit('change', { what, id });

async function lockParcel(c, id) {
  const r = await c.query('SELECT p.*, d.name AS driver_name FROM parcels p LEFT JOIN drivers d ON d.id = p.driver_id WHERE p.id = $1 FOR UPDATE OF p', [id]);
  return r.rows[0];
}
// Insert a history row. Returns false when this event_id was already stored (duplicate submission).
async function addEvent(c, e) {
  const r = await c.query(
    `INSERT INTO parcel_events(event_id, parcel_id, kind, status, from_status, attempt, occurred_at, actor, driver_id, note, reason, applied, detail)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT (event_id) DO NOTHING`,
    [e.eventId, e.parcelId, e.kind, e.status || null, e.from || null, e.attempt || 1, e.at || new Date(), e.actor || null, e.driverId || null, e.note || null, e.reason || null, e.applied !== false, e.detail || null]);
  return r.rowCount === 1;
}

// ---------- manifest import ----------
async function importManifest({ filename, data, csv, rows, shop, actor, base, sample = false, at = null }) {
  const table = rows ? { filename: filename || 'api-import', rows: rows.map((r, i) => ({ _row: i + 2, ...canonicalize(r) })) } : await readTable({ filename, data, csv });
  const { valid, rejected } = validateRows(table.rows, { defaultShop: clean(shop, 80), defaultDate: dateStr() });
  const out = await db.tx(async c => {
    const mid = (await c.query('INSERT INTO manifests(filename, shop, uploaded_by, total_rows, is_sample) VALUES ($1,$2,$3,$4,$5) RETURNING id',
      [table.filename, clean(shop, 80) || '(from file)', actor, table.rows.length, sample])).rows[0].id;
    const existing = new Set((await c.query('SELECT tracking_number FROM parcels WHERE tracking_number = ANY($1)', [valid.map(v => v.tracking)])).rows.map(r => r.tracking_number));
    const drivers = (await c.query('SELECT id, name FROM drivers WHERE active')).rows;
    const problems = [...rejected], imported = [];
    for (const v of valid) {
      if (existing.has(v.tracking)) { problems.push({ row: v.row, tracking: v.tracking, type: 'duplicate', message: `Tracking number ${v.tracking} already exists (imported earlier)` }); continue; }
      let drv = null;
      if (v.driverName) { drv = drivers.find(d => d.name.toLowerCase() === v.driverName.toLowerCase()); if (!drv) { problems.push({ row: v.row, tracking: v.tracking, type: 'invalid', message: `Driver "${v.driverName}" does not exist` }); continue; } }
      const ts = at ? new Date(at) : new Date();
      const ins = await c.query(
        `INSERT INTO parcels(tracking_number, token, shop, order_ref, recipient_name, recipient_phone, recipient_email, address, description, weight_kg, delivery_date, due_time, manifest_id, is_sample, status_at, created_at, updated_at, priority)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$15,$15,$16) ON CONFLICT (tracking_number) DO NOTHING RETURNING *`,
        [v.tracking, crypto.randomBytes(16).toString('base64url'), v.shop, v.orderRef || null, v.recipient, v.phone || null, v.email || null, v.address, v.description || null, v.weight, v.date, v.due, mid, sample, ts, v.priority || 'standard']);
      if (!ins.rowCount) { problems.push({ row: v.row, tracking: v.tracking, type: 'duplicate', message: `Tracking number ${v.tracking} was imported at the same moment by another upload` }); continue; }
      const p = ins.rows[0], evId = `import:${mid}:${p.id}`;
      await addEvent(c, { eventId: evId, parcelId: p.id, kind: 'import', status: 'imported', attempt: 1, at: ts, actor, note: `Imported from ${table.filename} (row ${v.row})` });
      await notify.queue(c, p, evId, 'imported', base);
      if (drv) await assignInTx(c, p.id, drv.id, { actor, base, eventId: `assign:${mid}:${p.id}`, at: new Date(ts.getTime() + 1000) });
      imported.push(p.tracking_number);
    }
    problems.sort((a, b) => a.row - b.row);
    const dups = problems.filter(p => p.type === 'duplicate'), errs = problems.filter(p => p.type !== 'duplicate');
    await c.query('UPDATE manifests SET imported_count=$2, duplicate_count=$3, error_count=$4, problems=$5 WHERE id=$1', [mid, imported.length, dups.length, errs.length, JSON.stringify(problems.slice(0, 300))]);
    return { manifestId: mid, filename: table.filename, totalRows: table.rows.length, imported: imported.length, trackingNumbers: imported, duplicates: dups, errors: errs };
  });
  changed('import');
  return out;
}

// ---------- assignment / retry ----------
async function assignInTx(c, parcelId, driverId, o = {}) {
  const p = await lockParcel(c, parcelId); if (!p) throw http(404, 'Parcel not found');
  if (p.status === 'delivered') throw http(409, 'Delivered parcels cannot be reassigned');
  if (p.shipment_type === 'international') throw http(409, 'International shipments are not delivered by our local drivers. Update their milestones in the International section.');
  if (p.source === 'booking' && p.pickup_id && !(await c.query("SELECT 1 FROM pickups WHERE id = $1 AND status = 'picked_up'", [p.pickup_id])).rowCount) throw http(409, 'This parcel has not been collected from the sender yet');
  const d = (await c.query('SELECT id, name FROM drivers WHERE id = $1 AND active', [driverId])).rows[0]; if (!d) throw http(400, 'Driver not found');
  const retry = p.status === 'failed';
  if (!retry && p.driver_id === d.id && p.status !== 'imported') return { changed: false, parcel: view(p) };
  const attempt = retry ? p.attempt + 1 : p.attempt, eventId = o.eventId || `assign:${uid()}`, when = o.at ? new Date(o.at) : new Date();
  const fresh = await addEvent(c, { eventId, parcelId: p.id, kind: retry ? 'retry' : 'assign', status: 'assigned', from: p.status, attempt, at: when, actor: o.actor, driverId: d.id,
    note: `${retry ? 'Retry scheduled. ' : ''}Assigned to ${d.name}` });
  if (!fresh) return { changed: false, duplicate: true, parcel: view(p) };
  const up = (await c.query(`UPDATE parcels SET driver_id=$2, status='assigned', status_at=$3, attempt=$4, failure_reason=NULL, delivery_note=NULL, updated_at=now() WHERE id=$1 RETURNING *`, [p.id, d.id, when, attempt])).rows[0];
  const np = { ...up, driver_name: d.name };
  if (retry) await notify.queue(c, np, eventId, 'retry', o.base);
  return { changed: true, retry, parcel: view(np) };
}
async function assign({ parcelId, driverId, requestId, actor, base }) {
  const r = await db.tx(c => assignInTx(c, parcelId, driverId, { actor, base, eventId: requestId ? `assign:${clean(requestId, 60)}:${parcelId}` : null }));
  if (r.changed) changed('assign', parcelId); return r;
}
async function retry({ parcelId, driverId, requestId, actor, base }) {
  const cur = (await db.query('SELECT status, driver_id FROM parcels WHERE id = $1', [parcelId])).rows[0];
  if (!cur) throw http(404, 'Parcel not found'); if (cur.status !== 'failed') throw http(409, 'Only failed deliveries can be retried');
  return assign({ parcelId, driverId: driverId || cur.driver_id, requestId, actor, base });
}
async function bulkAssign({ ids, driverId, auto, actor, base }) {
  if (!Array.isArray(ids) || !ids.length) throw http(400, 'Select at least one parcel');
  const out = await db.tx(async c => {
    const res = [];
    for (const id of ids.slice(0, 500).map(Number).filter(Boolean)) {
      let did = driverId;
      if (auto) did = (await c.query(`SELECT d.id FROM drivers d LEFT JOIN parcels p ON p.driver_id = d.id AND p.status NOT IN ('delivered','failed') WHERE d.active GROUP BY d.id ORDER BY count(p.id), d.id LIMIT 1`)).rows[0]?.id;
      if (!did) throw http(400, 'No active driver available');
      try { const r = await assignInTx(c, id, did, { actor, base }); res.push({ id, ok: true, changed: r.changed }); }
      catch (e) { if (!e.status) throw e; res.push({ id, ok: false, error: e.message }); }
    }
    return res;
  });
  changed('assign'); return out;
}

// ---------- driver events ----------
function validatePhoto(s) {
  if (s.length > 650000) throw http(413, 'Photo is too large (max 450 KB). Use a smaller photo');
  const m = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/=]+)$/.exec(s); if (!m) throw http(400, 'Photo must be a JPEG or PNG image');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length < 100) throw http(400, 'Photo is empty or corrupted'); if (buf.length > 450 * 1024) throw http(413, 'Photo is too large (max 450 KB). Use a smaller photo');
  const jpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff, png = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  if ((m[1] === 'image/jpeg' && !jpeg) || (m[1] === 'image/png' && !png)) throw http(400, 'The file content is not a valid image');
  return { mime: m[1], buf };
}
async function driverEvent(driver, body, base, opts = {}) {
  body = body || {};
  const eventId = clean(body.eventId, 80); if (!/^[\w.:-]{8,80}$/.test(eventId)) throw http(400, 'eventId is required');
  const parcelId = parseInt(body.parcelId, 10); if (!parcelId) throw http(400, 'parcelId is required');
  const kind = body.kind === 'note' ? 'note' : 'status', note = clean(body.note, 300), now = Date.now();
  let at = Number(body.at) || now; if (!(at > now - 7 * 864e5)) at = now; if (at > now) at = now;
  const photo = body.photo ? validatePhoto(String(body.photo)) : null;
  const out = await db.tx(async c => {
    const p = await lockParcel(c, parcelId); if (!p) throw http(404, 'Parcel not found');
    if (p.driver_id !== driver.id) throw http(403, 'This parcel is not assigned to you');
    if (!opts.trusted) await c.query('UPDATE drivers SET last_seen = now() WHERE id = $1', [driver.id]);
    if ((await c.query('SELECT 1 FROM parcel_events WHERE event_id = $1', [eventId])).rowCount) return { ok: true, duplicate: true, applied: false, parcel: view(p) };
    const prevAt = new Date(p.status_at).getTime(), occurred = new Date(opts.trusted ? at : Math.max(at, prevAt));
    if (kind === 'note') {
      if (!note) throw http(400, 'Please write a note');
      await addEvent(c, { eventId, parcelId, kind: 'note', status: p.status, attempt: p.attempt, at: occurred, actor: driver.name, driverId: driver.id, note });
      return { ok: true, applied: true, note: true, parcel: view(p) };
    }
    const to = clean(body.status, 30);
    if (!STATUSES.includes(to) || to === 'imported' || to === 'assigned') throw http(400, 'Invalid status');
    if (RANK[to] <= RANK[p.status]) { // parcel already moved past this step: keep the record, change nothing
      await addEvent(c, { eventId, parcelId, kind: 'status', status: to, from: p.status, attempt: p.attempt, at: occurred, actor: driver.name, driverId: driver.id, note, applied: false, detail: `Ignored: parcel was already ${LABEL[p.status]}` });
      return { ok: true, applied: false, ignored: true, parcel: view(p) };
    }
    if (!NEXT[p.status].includes(to)) throw http(409, `Invalid status change: ${LABEL[p.status]} to ${LABEL[to]}. Do the steps in order`);
    let reason = null;
    if (to === 'failed') {
      reason = clean(body.reason, 60); if (!FAIL_REASONS.includes(reason)) throw http(400, 'Please choose a failure reason');
      if (reason === 'Other' && !note) throw http(400, 'Please describe the problem in the note');
      if (!note && !photo) throw http(400, 'Add a note or a photo as proof of the failed delivery');
    }
    const up = (await c.query(`UPDATE parcels SET status=$2, status_at=$3, failure_reason=$4, delivery_note=$5, updated_at=now() WHERE id=$1 RETURNING *`,
      [parcelId, to, occurred, reason, isFinal(to) ? (note || null) : p.delivery_note])).rows[0];
    const np = { ...up, driver_name: p.driver_name };
    await addEvent(c, { eventId, parcelId, kind: 'status', status: to, from: p.status, attempt: p.attempt, at: occurred, actor: driver.name, driverId: driver.id, note, reason });
    if (photo) {
      await c.query('INSERT INTO proofs(parcel_id, event_id, mime, size_bytes, data) VALUES ($1,$2,$3,$4,$5)', [parcelId, eventId, photo.mime, photo.buf.length, photo.buf]);
      np.has_proof = (await c.query('UPDATE parcels SET has_proof = true WHERE id = $1 RETURNING has_proof', [parcelId])).rows[0].has_proof;
    }
    await notify.queue(c, np, eventId, to, base, { reason });
    return { ok: true, applied: true, parcel: view(np) };
  });
  if (out.applied) changed('status', parcelId); else if (!out.duplicate) changed('event', parcelId);
  return out;
}

// ---------- read models ----------
// Booked parcels stay out of delivery planning, counts and reports until the sender's pickup is completed.
const VISIBLE = `NOT (p.source = 'booking' AND p.pickup_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pickups k WHERE k.id = p.pickup_id AND k.status = 'picked_up')) AND COALESCE(p.shipment_type, '') <> 'international'`;
function scopeSql(scope, params, where) {
  if (scope === 'real') where.push('NOT p.is_sample'); else if (scope === 'sample') where.push('p.is_sample');
}
async function board({ date, scope }) {
  const where = [], params = [];
  if (date && date !== 'all') { params.push(date); where.push(`p.delivery_date = $${params.length}`); }
  scopeSql(scope, params, where); where.push(VISIBLE); const W = 'WHERE ' + where.join(' AND ');
  const rows = (await db.query(`${PARCEL_SQL} ${W} ORDER BY COALESCE(p.due_time,'99:99'), p.id LIMIT 3000`, params)).rows;
  const drivers = (await db.query('SELECT id, name, phone, active, last_seen FROM drivers ORDER BY id')).rows.map(d => ({ id: d.id, name: d.name, phone: d.phone, active: d.active, lastSeen: ms(d.last_seen) }));
  const act = (await db.query(`SELECT e.*, p.tracking_number FROM parcel_events e JOIN parcels p ON p.id = e.parcel_id ${W} ORDER BY e.id DESC LIMIT 25`, params)).rows
    .map(e => ({ ...eventView(e), trackingNumber: e.tracking_number, parcelId: e.parcel_id }));
  const w2 = [VISIBLE], p2 = []; scopeSql(scope, p2, w2);
  const others = (await db.query(`SELECT count(*)::int AS n, max(p.delivery_date) AS latest FROM parcels p ${w2.length ? 'WHERE ' + w2.join(' AND ') : ''}`, p2)).rows[0];
  const uw = ['n.read_at IS NULL'], up = []; scopeSql(scope, up, uw);
  const unread = (await db.query(`SELECT count(*)::int AS n FROM notifications n JOIN parcels p ON p.id = n.parcel_id WHERE ${uw.join(' AND ')}`, up)).rows[0].n;
  const pickupsOpen = (await db.query("SELECT count(*)::int AS n FROM pickups WHERE status IN ('requested','rescheduled')")).rows[0].n;
  const intlHold = (await db.query("SELECT count(*)::int AS n FROM parcels WHERE intl_stage = 'customs_hold'")).rows[0].n;
  // New customer bookings that the driver has not collected yet. Shown in their own list so they never count as deliveries.
  const aw = ["p.source = 'booking'", "k.status <> 'picked_up'", "COALESCE(p.shipment_type, '') <> 'international'"], ap = []; scopeSql(scope, ap, aw);
  const awaiting = (await db.query(`SELECT p.id, p.tracking_number, p.recipient_name, p.sender_name, p.created_at, k.id AS pk_id, k.ref, k.status AS pk_status, k.pickup_date::text AS pk_date, k.slot, d.name AS driver_name
    FROM parcels p JOIN pickups k ON k.id = p.pickup_id LEFT JOIN drivers d ON d.id = k.driver_id WHERE ${aw.join(' AND ')} ORDER BY p.id DESC LIMIT 50`, ap)).rows
    .map(r => ({ id: r.id, trackingNumber: r.tracking_number, recipient: r.recipient_name, sender: r.sender_name, bookedAt: ms(r.created_at), pickupRef: r.ref, pickupStatus: r.pk_status, pickupLabel: PK_LABEL[r.pk_status], pickupDate: r.pk_date, slot: r.slot, driver: r.driver_name }));
  return { now: Date.now(), today: dateStr(), date: date || dateStr(), parcels: rows.map(view), awaiting, drivers, activity: act, unread, pickupsOpen, intlHold, anyDates: { count: others.n, latest: others.latest } };
}
async function parcelDetail(id) {
  const p = (await db.query(`${PARCEL_SQL} WHERE p.id = $1`, [id])).rows[0]; if (!p) throw http(404, 'Parcel not found');
  const ev = (await db.query('SELECT * FROM parcel_events WHERE parcel_id = $1 ORDER BY id', [id])).rows;
  const nt = (await db.query('SELECT * FROM notifications WHERE parcel_id = $1 ORDER BY id', [id])).rows;
  const pr = (await db.query('SELECT id, event_id, mime, size_bytes, created_at FROM proofs WHERE parcel_id = $1 ORDER BY id', [id])).rows;
  const international = p.shipment_type === 'international' ? await require('./international').adminInfo(id) : null;
  return { parcel: view(p), international, events: ev.map(eventView), notifications: nt.map(notifView), proofs: pr.map(x => ({ id: x.id, eventId: x.event_id, mime: x.mime, size: x.size_bytes, at: ms(x.created_at) })) };
}
const notifView = n => ({ id: n.id, eventId: n.event_id, parcelId: n.parcel_id, channel: n.channel, recipient: n.recipient, trigger: n.trigger_status, subject: n.subject, body: n.body,
  status: n.delivery_status, failure: n.failure_reason, createdAt: ms(n.created_at), sentAt: ms(n.sent_at), trackingNumber: n.tracking_number, recipientName: n.recipient_name, read: !!n.read_at });
async function notifications({ date, scope, channel, status, q }) {
  const where = [], params = [];
  if (date && date !== 'all') { params.push(date); where.push(`p.delivery_date = $${params.length}`); }
  scopeSql(scope, params, where);
  if (channel === 'sms' || channel === 'email') { params.push(channel); where.push(`n.channel = $${params.length}`); }
  if (['queued', 'sent', 'failed'].includes(status)) { params.push(status); where.push(`n.delivery_status = $${params.length}`); }
  if (q) { params.push('%' + clean(q, 60).toLowerCase() + '%'); where.push(`(lower(p.tracking_number) LIKE $${params.length} OR lower(n.recipient) LIKE $${params.length} OR lower(p.recipient_name) LIKE $${params.length})`); }
  const rows = (await db.query(`SELECT n.*, p.tracking_number, p.recipient_name FROM notifications n JOIN parcels p ON p.id = n.parcel_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY n.id DESC LIMIT 500`, params)).rows;
  return rows.map(notifView);
}

// Mark notifications read (idempotent): by ids, or everything visible in the scope.
async function markRead({ ids, all, scope }) {
  if (all) { const w = ['n.read_at IS NULL'], pr = []; scopeSql(scope, pr, w); const r = await db.query(`UPDATE notifications n SET read_at = now() FROM parcels p WHERE p.id = n.parcel_id AND ${w.join(' AND ')}`, pr); return { updated: r.rowCount }; }
  const list = (Array.isArray(ids) ? ids : []).map(x => parseInt(x, 10)).filter(Number.isInteger).slice(0, 500);
  if (!list.length) return { updated: 0 };
  const r = await db.query('UPDATE notifications SET read_at = now() WHERE id = ANY($1) AND read_at IS NULL', [list]); return { updated: r.rowCount };
}
// Public, non-personal numbers for the home page (counts only).
let statsCache = null;
async function publicStats() {
  if (statsCache && Date.now() - statsCache.t < 60000) return statsCache.v;
  const r = (await db.query(`SELECT count(*)::int AS total, count(*) FILTER (WHERE status='delivered')::int AS delivered, count(*) FILTER (WHERE status='failed')::int AS failed, count(*) FILTER (WHERE delivery_date = $1)::int AS today, count(DISTINCT shop)::int AS shops FROM parcels`, [dateStr()])).rows[0];
  const v = { total: r.total, delivered: r.delivered, today: r.today, shops: r.shops, successRate: r.delivered + r.failed ? Math.round(r.delivered * 100 / (r.delivered + r.failed)) : null };
  statsCache = { t: Date.now(), v }; return v;
}

async function report({ date, scope }) {
  date = date || dateStr();
  const where = ['p.delivery_date = $1', VISIBLE], params = [date]; scopeSql(scope, params, where); const W = 'WHERE ' + where.join(' AND ');
  const rows = (await db.query(`${PARCEL_SQL} ${W} LIMIT 5000`, params)).rows;
  const ev = (await db.query(`SELECT e.status, e.reason, to_char(e.occurred_at AT TIME ZONE '${TZ.replace(/[^A-Za-z_\/+-]/g, '')}', 'HH24') AS hh FROM parcel_events e JOIN parcels p ON p.id = e.parcel_id ${W} AND e.applied AND e.kind = 'status' AND e.status IN ('delivered','failed')`, params)).rows;
  const mw = ['(created_at AT TIME ZONE $2)::date = $1::date']; if (scope === 'real') mw.push('NOT is_sample'); else if (scope === 'sample') mw.push('is_sample');
  const mf = (await db.query(`SELECT count(*)::int AS n, COALESCE(sum(imported_count),0)::int AS imp FROM manifests WHERE ${mw.join(' AND ')}`, [date, TZ])).rows[0];
  const n = s => rows.filter(p => p.status === s).length, delivered = n('delivered'), failed = n('failed'), open = rows.filter(p => !isFinal(p.status)).length;
  const onTime = p => p.status === 'delivered' && (!p.due_time || hm(ms(p.status_at)) <= p.due_time), pct = (a, b) => (b ? Math.round(a * 1000 / b) / 10 : null);
  const failReasons = {}, byHour = {};
  ev.forEach(e => { if (e.status === 'failed') failReasons[e.reason || 'Other'] = (failReasons[e.reason || 'Other'] || 0) + 1; (byHour[e.hh] = byHour[e.hh] || { delivered: 0, failed: 0 })[e.status]++; });
  const drivers = (await db.query('SELECT id, name FROM drivers ORDER BY id')).rows.map(d => {
    const m = rows.filter(p => p.driver_id === d.id), dd = m.filter(p => p.status === 'delivered'), ff = m.filter(p => p.status === 'failed');
    return { id: d.id, name: d.name, assigned: m.length, delivered: dd.length, failed: ff.length, open: m.length - dd.length - ff.length, onTime: m.filter(onTime).length, successRate: pct(dd.length, dd.length + ff.length) };
  }).filter(d => d.assigned);
  const tz = TZ.replace(/[^A-Za-z_\/+-]/g, ''), tw = ['p.delivery_date BETWEEN $1::date - 6 AND $1::date', VISIBLE], tp = [date]; scopeSql(scope, tp, tw);
  const trend = (await db.query(`SELECT p.delivery_date::text AS date, count(*)::int AS total, count(*) FILTER (WHERE p.status = 'delivered')::int AS delivered, count(*) FILTER (WHERE p.status = 'failed')::int AS failed,
    count(*) FILTER (WHERE p.status = 'delivered' AND (p.due_time IS NULL OR to_char(p.status_at AT TIME ZONE '${tz}', 'HH24:MI') <= p.due_time))::int AS on_time, round(avg(p.rating)::numeric, 1)::float AS rating, count(p.rating)::int AS rated
    FROM parcels p WHERE ${tw.join(' AND ')} GROUP BY 1 ORDER BY 1`, tp)).rows.map(r => ({ date: r.date, total: r.total, delivered: r.delivered, failed: r.failed, onTimeRate: pct(r.on_time, r.delivered), rating: r.rating, rated: r.rated }));
  const rated = rows.filter(p => p.rating);
  return { date, scope: scope || 'all', totalImported: rows.length, trend, rating: { count: rated.length, avg: rated.length ? Math.round(rated.reduce((a, p) => a + p.rating, 0) * 10 / rated.length) / 10 : null }, assigned: rows.filter(p => p.driver_id).length, unassigned: rows.filter(p => !p.driver_id).length, delivered, failed, pending: open,
    outForDelivery: n('out_for_delivery'), delayed: rows.filter(isDelayed).length, failedAttempts: ev.filter(e => e.status === 'failed').length,
    successRate: pct(delivered, delivered + failed), completionRate: pct(delivered + failed, rows.length), onTimeRate: pct(rows.filter(onTime).length, delivered),
    failReasons, byHour, drivers, manifests: { uploads: mf.n, parcelsImported: mf.imp }, byStatus: Object.fromEntries(STATUSES.map(s => [s, n(s)])) };
}
async function reportCsv({ date, scope }) {
  const where = ['p.delivery_date = $1', VISIBLE], params = [date || dateStr()]; scopeSql(scope, params, where);
  const rows = (await db.query(`${PARCEL_SQL} WHERE ${where.join(' AND ')} ORDER BY p.id`, params)).rows;
  const q = v => { let t = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return '"' + t.replace(/"/g, '""') + '"'; }; // neutralise spreadsheet formulas
  return [['date', 'tracking_number', 'shop', 'recipient', 'driver', 'status', 'attempt', 'status_time', 'failure_reason', 'note', 'sample'].join(',')]
    .concat(rows.map(p => [p.delivery_date, p.tracking_number, p.shop, p.recipient_name, p.driver_name, LABEL[p.status], p.attempt, new Date(p.status_at).toISOString(), p.failure_reason, p.delivery_note, p.is_sample ? 'yes' : 'no'].map(q).join(','))).join('\n');
}

// ---------- public tracking ----------
async function publicTrack(token) {
  const p = (await db.query('SELECT * FROM parcels WHERE token = $1', [String(token).slice(0, 60)])).rows[0]; if (!p) return null;
  const ev = (await db.query(`SELECT * FROM parcel_events WHERE parcel_id = $1 AND applied AND kind IN ('import','status','assign','retry','booking','pickup','milestone') ORDER BY id`, [p.id])).rows;
  const intl = p.shipment_type === 'international' ? require('./international') : null;
  const timeline = [];
  for (const e of ev) {
    let label, extra = {};
    if (e.kind === 'booking') { timeline.push({ status: 'imported', label: 'Booking confirmed', at: ms(e.occurred_at), attempt: 1 }); continue; }
    if (e.kind === 'milestone') { timeline.push({ status: e.detail === 'delivered' ? 'delivered' : e.detail === 'delivery_failed' || e.detail === 'returned' || e.detail === 'customs_hold' ? 'failed' : 'out_for_delivery', label: intl.MILESTONES[e.detail], at: ms(e.occurred_at), attempt: 1, ...(e.reason ? { reason: e.reason } : {}), ...(e.note ? { note: e.note } : {}) }); continue; }
    if (e.kind === 'pickup') { const pk = PK_LABEL[e.detail] || 'Pickup update'; timeline.push({ status: e.detail === 'picked_up' ? 'picked_up' : e.detail === 'failed' ? 'failed' : 'assigned', label: 'Pickup: ' + pk, at: ms(e.occurred_at), attempt: e.attempt, ...(e.detail === 'failed' ? { reason: e.reason } : {}) }); continue; }
    if (e.kind === 'import') label = 'Manifest Imported'; else if (e.kind === 'assign') label = 'Assigned to Driver';
    else if (e.kind === 'retry') label = `Re-delivery scheduled (attempt ${e.attempt})`; else label = LABEL[e.status];
    if (e.kind === 'status' && e.status === 'failed') extra = { reason: e.reason, note: e.note }; if (e.kind === 'status' && e.status === 'delivered' && e.note) extra = { note: e.note };
    if (timeline.length && timeline[timeline.length - 1].label === label && e.kind === 'assign') continue;
    timeline.push({ status: e.kind === 'retry' ? 'assigned' : e.status || 'imported', label, at: ms(e.occurred_at), attempt: e.attempt, ...extra });
  }
  let ahead = null;
  if (p.status === 'out_for_delivery' && p.driver_id) ahead = (await db.query(`SELECT count(*)::int AS n FROM parcels WHERE driver_id = $1 AND delivery_date = $2 AND id <> $3 AND status NOT IN ('delivered','failed') AND (COALESCE(due_time,'99:99'), id) < (COALESCE($4::text,'99:99'), $3)`, [p.driver_id, p.delivery_date, p.id, p.due_time])).rows[0].n;
  let driver = null; // first name only, never the driver's phone
  if (p.driver_id && ['assigned', 'picked_up', 'out_for_delivery'].includes(p.status)) { const d = (await db.query('SELECT name FROM drivers WHERE id = $1', [p.driver_id])).rows[0]; if (d) driver = { name: d.name.split(/\s+/)[0] }; }
  let pickup = null, statusLabel = LABEL[p.status];
  if (p.source === 'booking') {
    if (p.pickup_id) { const k = (await db.query('SELECT status, pickup_date, slot, attempt, failure_reason, city FROM pickups WHERE id = $1', [p.pickup_id])).rows[0]; if (k) { pickup = { status: k.status, label: PK_LABEL[k.status], date: k.pickup_date, slot: k.slot, attempt: k.attempt, reason: k.status === 'failed' ? k.failure_reason : null, city: k.city }; if (k.status !== 'picked_up' && p.status === 'imported') statusLabel = k.status === 'failed' ? 'Pickup failed' : 'Pickup ' + PK_LABEL[k.status].toLowerCase(); else if (p.status === 'imported') statusLabel = 'Collected, preparing for delivery'; } }
  }
  let international = null;
  if (intl) { international = await intl.trackInfo(db, p); if (international.stage) statusLabel = international.stageLabel; else if (pickup && pickup.status === 'picked_up') statusLabel = 'Collected, awaiting export processing'; delete international.resume; }
  const live = p.status === 'out_for_delivery' && p.driver_id ? await require('./location').liveFor(p.driver_id) : null; // only while out for delivery
  const initials = p.recipient_name.split(/\s+/).map(x => x[0]).slice(0, 2).join('.').toUpperCase() + '.';
  return { trackingNumber: p.tracking_number, shop: p.shop, description: p.description, priority: p.priority || 'standard', booking: p.source === 'booking', route: p.source === 'booking' ? { from: p.origin_city, to: p.dest_city } : null, international, pickup, service: p.service_code, status: p.status, statusLabel, attempt: p.attempt, updatedAt: ms(p.status_at), deliveryDate: p.delivery_date, due: p.due_time,
    estimate: isFinal(p.status) ? null : p.delivery_date + (p.due_time ? ' by ' + p.due_time : ''), delayed: isDelayed(p), recipient: initials, stopsAhead: ahead,
    failure: p.status === 'failed' ? { reason: p.failure_reason, note: p.delivery_note } : null, deliveryNote: p.status === 'delivered' ? p.delivery_note : null, hasProof: p.has_proof && p.status === 'delivered', driver, live, rating: p.rating ? { value: p.rating, comment: p.rating_comment } : null, notifyPref: p.notify_pref, timeline };
}
async function rate(token, rating, comment) {
  const r = parseInt(rating, 10); if (!(r >= 1 && r <= 5)) throw http(400, 'Choose 1 to 5 stars');
  const u = await db.query("UPDATE parcels SET rating = $2, rating_comment = $3, rated_at = now() WHERE token = $1 AND status = 'delivered' RETURNING id", [String(token).slice(0, 60), r, clean(comment, 300) || null]);
  if (!u.rowCount) throw http(400, 'You can rate a parcel after it has been delivered'); changed('rating', u.rows[0].id); return { ok: true };
}
async function setNotifyPref(token, pref) {
  if (!['both', 'sms', 'email', 'none'].includes(pref)) throw http(400, 'Unknown choice');
  const u = await db.query('UPDATE parcels SET notify_pref = $2 WHERE token = $1 RETURNING id', [String(token).slice(0, 60), pref]);
  if (!u.rowCount) throw http(404, 'Tracking link not found'); changed('prefs', u.rows[0].id); return { ok: true };
}
// Proactive delay alert: one message per parcel and attempt (idempotent by event id), only for parcels on a driver's route today.
async function alertDelays(base) {
  const rows = (await db.query(`${PARCEL_SQL} WHERE p.delivery_date = $1 AND p.driver_id IS NOT NULL AND p.status IN ('assigned','picked_up','out_for_delivery') AND p.due_time IS NOT NULL`, [dateStr()])).rows.filter(isDelayed);
  let n = 0; for (const p of rows) n += await db.tx(c => notify.queue(c, p, `delay:${p.id}:${p.attempt}`, 'delayed', base));
  if (n) changed('delay'); return n;
}
async function lookup(tracking, last4) {
  const t = clean(tracking, 60).toUpperCase().replace(/\s+/g, ''), d = String(last4 || '').replace(/\D/g, '');
  if (!t || d.length !== 4) throw http(400, 'Enter your tracking number and the last 4 digits of your phone number');
  const r = await db.query(`SELECT token FROM parcels WHERE tracking_number = $1 AND (regexp_replace(COALESCE(recipient_phone,''), '\\D', '', 'g') LIKE '%' || $2 OR regexp_replace(COALESCE(sender_phone,''), '\\D', '', 'g') LIKE '%' || $2)`, [t, d]);
  if (!r.rowCount) throw http(404, 'We could not find a parcel with those details. Please check the tracking number and phone digits');
  return r.rows[0].token;
}

// ---------- drivers, driver app data, settings ----------
async function driverParcels(driverId, date) {
  date = date || dateStr();
  const rows = (await db.query(`${PARCEL_SQL} WHERE p.driver_id = $1 AND (p.delivery_date = $2 OR (p.delivery_date < $2 AND p.status NOT IN ('delivered','failed'))) ORDER BY COALESCE(p.due_time,'99:99'), p.id`, [driverId, date])).rows;
  await db.query('UPDATE drivers SET last_seen = now() WHERE id = $1', [driverId]);
  const ev = rows.length ? (await db.query(`SELECT parcel_id, kind, status, occurred_at, note, reason FROM parcel_events WHERE parcel_id = ANY($1) AND applied ORDER BY id`, [rows.map(r => r.id)])).rows : [];
  return rows.map(p => ({ ...view(p), history: ev.filter(e => e.parcel_id === p.id).map(e => ({ kind: e.kind, status: e.status, label: LABEL[e.status], at: ms(e.occurred_at), note: e.note, reason: e.reason })) }));
}
async function createDriver({ name, phone, pin }) {
  name = clean(name, 60); if (name.length < 2) throw http(400, 'Driver name is required'); if (!/^\d{4,8}$/.test(String(pin || ''))) throw http(400, 'PIN must be 4 to 8 digits');
  const r = await db.query('INSERT INTO drivers(name, phone, pin_hash) VALUES ($1,$2,$3) RETURNING id, name', [name, clean(phone, 30) || null, hashPin(pin)]);
  changed('driver'); return r.rows[0];
}
const getSetting = async k => (await db.query('SELECT value FROM settings WHERE key = $1', [k])).rows[0]?.value;
const setSetting = (k, v) => db.query('INSERT INTO settings(key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [k, v]);

module.exports = { addEvent, PK_LABEL, VISIBLE, uid, clean, dateStr, rate, setNotifyPref, alertDelays, bus, http, view, importManifest, assign, retry, bulkAssign, driverEvent, board, parcelDetail, notifications, markRead, publicStats, report, reportCsv, publicTrack, lookup, driverParcels, createDriver, getSetting, setSetting, changed };
