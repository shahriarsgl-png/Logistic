'use strict';
// Customer bookings (single parcel, domestic) and doorstep pickup management.
// A booking creates a parcel (so it gets a tracking number and a public tracking page) and a pickup request.
// The parcel stays out of delivery planning until the pickup is completed (see VISIBLE in service.js).
const crypto = require('crypto');
const db = require('./db');
const rates = require('./rates');
const notify = require('./notify');
const svc = require('./service');
const intlLib = require('./international');
const customersLib = require('./customers');
const { dateStr, nowMin } = require('./time');
const { addEvent, PK_LABEL, clean, http } = svc;

const FAIL_REASONS = ['Sender not available', 'Parcel not ready', 'Wrong or incomplete address', 'Cannot access the location', 'Package does not match the booking', 'Other'];
const LOCATION_TYPES = ['residential', 'office', 'business'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const slotStart = s => { const [h, m] = s.split('-')[0].split(':').map(Number); return h * 60 + m; };
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

// ---------- pickup slots ----------
async function slots(date, c = db) {
  const S = await rates.getSettings(), today = dateStr();
  if (!isDate(date)) throw http(400, 'Choose a pickup date'); if (date < today) throw http(400, 'Pickup date cannot be in the past'); if (date > addDays(today, 60)) throw http(400, 'Pickups can be booked up to 60 days ahead');
  const days = String(S.pickup_days).split(',').map(Number), dow = new Date(date + 'T00:00:00Z').getUTCDay();
  if (!days.includes(dow)) return { date, available: false, reason: 'No pickups on this day', slots: [] };
  const list = String(S.pickup_slots).split(',').filter(Boolean);
  const used = Object.fromEntries((await c.query("SELECT slot, count(*)::int AS n FROM pickups WHERE pickup_date = $1 AND status <> 'failed' GROUP BY slot", [date])).rows.map(r => [r.slot, r.n]));
  const out = list.map(sl => { const left = Math.max(0, S.pickup_capacity - (used[sl] || 0)), past = date === today && slotStart(sl) <= nowMin() + 60; return { slot: sl, left, available: left > 0 && !past, reason: past ? 'Too soon' : left <= 0 ? 'Full' : null }; });
  return { date, available: out.some(x => x.available), reason: out.some(x => x.available) ? null : 'No free slots on this day', slots: out };
}

// ---------- booking ----------
function party(p, label, needContact) {
  p = p || {}; const name = clean(p.name, 100), phone = clean(p.phone, 30), email = clean(p.email, 120).toLowerCase(), address = clean(p.address, 200), city = clean(p.city, 60), postal = clean(p.postal, 12).toUpperCase(), country = clean(p.country, 2).toUpperCase();
  if (!name) throw http(400, `${label}: enter a name`); if (!address) throw http(400, `${label}: enter the street address`); if (!city) throw http(400, `${label}: enter the city`);
  if (needContact === 'phone' && phone.replace(/\D/g, '').length < 7) throw http(400, `${label}: enter a valid phone number`);
  if (needContact === 'both') { if (phone.replace(/\D/g, '').length < 7) throw http(400, `${label}: enter a valid phone number`); if (!EMAIL_RE.test(email)) throw http(400, `${label}: enter a valid email address`); }
  if (needContact === 'either' && phone.replace(/\D/g, '').length < 7 && !EMAIL_RE.test(email)) throw http(400, `${label}: enter a phone number or an email address`);
  if (phone && phone.replace(/\D/g, '').length < 7) throw http(400, `${label}: the phone number looks too short`); if (email && !EMAIL_RE.test(email)) throw http(400, `${label}: the email address is not valid`);
  return { name, phone, email, address, city, postal, country };
}
const trackingNo = () => { const d = dateStr().slice(2).replace(/-/g, ''); return `SR-${d}-${crypto.randomBytes(5).toString('base64url').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6).padEnd(6, 'X')}`; };

async function createBooking(input, base, customerId) {
  input = input || {}; const key = clean(input.requestId, 64); if (key.length < 8) throw http(400, 'Missing request id');
  const prior = (await db.query('SELECT * FROM parcels WHERE booking_key = $1', [key])).rows[0]; if (prior) return summary(prior, base, true);
  const sender = party(input.sender, 'Sender', 'both'), receiver = party(input.receiver, 'Receiver', 'both');
  sender.postal = sender.postal || clean(input.senderPostal, 12); receiver.postal = receiver.postal || '';
  if (!sender.postal || !receiver.postal) throw http(400, 'Enter the postal code for both the sender and the receiver');
  if (!/^[A-Z]{2}$/.test(sender.country) || !/^[A-Z]{2}$/.test(receiver.country)) throw http(400, 'Choose the country for both addresses');
  const S0 = await rates.getSettings(), intl = sender.country !== receiver.country;
  if (intl && sender.country !== S0.home_country) throw http(400, `International bookings are collected in ${S0.home_country}. Choose ${S0.home_country} as the sender country, or use the rate calculator for other routes.`);
  if (intl && receiver.phone.replace(/\D/g, '').length < 7) throw http(400, 'Receiver: enter a phone number, customs and the delivery partner need it');
  const customs = intl ? intlLib.validateCustoms(input.customs, S0.currency) : null;
  if (intl) input.declaredValue = customs.total;
  const pk = (Array.isArray(input.packages) ? input.packages : [])[0]; if (!pk || (input.packages || []).length !== 1 || Number(pk.qty || 1) !== 1) throw http(400, 'Single-package booking: enter exactly one package');
  const P = input.pickup || {}, type = LOCATION_TYPES.includes(P.type) ? P.type : null; if (!type) throw http(400, 'Choose the pickup location type');
  const pdate = clean(P.date, 10), pslot = clean(P.slot, 20); const contactName = clean(P.contactName, 100) || sender.name, contactPhone = clean(P.contactPhone, 30) || sender.phone;
  if (contactPhone.replace(/\D/g, '').length < 7) throw http(400, 'Enter a valid pickup contact phone number');
  const q = await rates.quote({ origin: { country: sender.country, city: sender.city, postal: sender.postal }, destination: { country: receiver.country, city: receiver.city, postal: receiver.postal }, packages: [pk], pickup: true, declaredValue: input.declaredValue, shipDate: pdate }, dateStr());
  const rcvAddr = `${receiver.address}, ${receiver.city} ${receiver.postal}${intl ? ', ' + receiver.country : ''}`;
  const service = q.services.find(x => x.code === input.service); if (!service) throw http(400, 'The selected service is not available for this shipment'); if (!service.pickupAvailable) throw http(400, 'Doorstep pickup is not available for this service');
  const contents = clean(input.contents, 120) || (customs ? customs.items.map(i => i.description).join(', ').slice(0, 120) : 'Parcel'), instr = clean(input.deliveryInstructions, 300) || null, declared = input.declaredValue === '' || input.declaredValue == null ? null : Number(input.declaredValue);
  const out = await db.tx(async c => {
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['pickup:' + pdate]);
    const sl = await slots(pdate, c); const slot = sl.slots.find(x => x.slot === pslot); if (!slot || !slot.available) throw http(409, slot && slot.reason === 'Full' ? 'That pickup slot is full. Please choose another.' : 'Choose an available pickup time slot');
    const dup = (await c.query("SELECT 1 FROM parcels WHERE source = 'booking' AND sender_phone = $1 AND recipient_name = $2 AND address = $3 AND created_at > now() - interval '2 minutes'", [sender.phone, receiver.name, rcvAddr])).rowCount;
    if (dup) throw http(409, 'An identical booking was just created. Check your confirmation message before booking again.');
    const pref = 'PU-' + dateStr().slice(2).replace(/-/g, '') + '-' + crypto.randomBytes(3).toString('hex').toUpperCase();
    const pu = (await c.query(`INSERT INTO pickups(ref, location_type, contact_name, contact_phone, address, city, postal, country, pickup_date, slot, instructions) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [pref, type, contactName, contactPhone, sender.address, sender.city, sender.postal, sender.country, pdate, pslot, clean(P.instructions, 300) || null])).rows[0];
    let par = null;
    for (let i = 0; i < 6 && !par; i++) {
      par = (await c.query(`INSERT INTO parcels(tracking_number, token, shop, recipient_name, recipient_phone, recipient_email, address, description, weight_kg, delivery_date, status, source, booking_key, service_code, quote_total, quote_currency, shipment_type,
          sender_name, sender_phone, sender_email, origin_city, dest_city, origin_country, dest_country, delivery_instructions, declared_value, pickup_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'imported','booking',$11,$12,$13,$14,$25,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24) ON CONFLICT (tracking_number) DO NOTHING RETURNING *`,
        [trackingNo(), crypto.randomBytes(16).toString('base64url'), sender.name, receiver.name, receiver.phone || null, receiver.email || null, rcvAddr, contents, Number(pk.weightKg), intl ? service.estimatedDelivery.to : service.estimatedDelivery.from,
          key, service.code, service.total, service.currency, sender.name, sender.phone, sender.email || null, sender.city, receiver.city, sender.country, receiver.country, instr, declared, pu.id, intl ? 'international' : 'domestic'])).rows[0];
    }
    if (!par) throw http(500, 'Could not generate a tracking number. Please try again.');
    if (intl) await intlLib.insertCustoms(c, par.id, customs);
    let invoice = null;
    if (customerId) {
      await c.query('UPDATE parcels SET customer_id = $2 WHERE id = $1', [par.id, customerId]);
      const cu = (await c.query('SELECT name, email FROM customers WHERE id = $1', [customerId])).rows[0], bd = service.breakdown, lines = bd.map((x, i) => ({ description: i === 0 ? `${x.label}: ${service.name}, ${par.tracking_number}, ${sender.city} to ${receiver.city}` : x.label, amount: x.amount }));
      const diff = Math.round((service.total - lines.reduce((a, l) => a + l.amount, 0)) * 100) / 100; if (diff) lines.push({ description: 'Rounding', amount: diff });
      invoice = await customersLib.createInvoice(c, customerId, { parcelId: par.id, currency: service.currency, dueDate: pdate, lines, billTo: { name: cu.name, email: cu.email, address: `${sender.address}, ${sender.city} ${sender.postal}`, country: sender.country } });
    }
    await c.query("INSERT INTO pickup_events(event_id, pickup_id, status, actor, note) VALUES ($1,$2,'requested','customer','Pickup requested with the booking')", [`pkev:${pu.id}:requested:1`, pu.id]);
    await addEvent(c, { eventId: `booking:${par.id}`, parcelId: par.id, kind: 'booking', status: 'imported', actor: 'customer', note: `Booked ${service.name}` });
    const x = { date: pdate, slot: pslot };
    await notify.queue(c, par, `booking:${par.id}`, 'booked', base, { ...x, to: { phone: sender.phone, email: sender.email } });
    await notify.queue(c, par, `booking:${par.id}:rcv`, 'booked_receiver', base);
    return { par, pu, service, quote: q, invoice };
  });
  svc.changed('booking', out.par.id);
  return { ...summary(out.par, base, false), price: { total: out.service.total, currency: out.service.currency, breakdown: out.service.breakdown }, service: { code: out.service.code, name: out.service.name, estimatedDelivery: out.service.estimatedDelivery, transit: out.service.transit }, pickup: pickupView(out.pu), indicative: false, invoice: out.invoice ? { id: out.invoice.id, number: out.invoice.number } : null, international: intl, customs: customs && { total: customs.total, currency: customs.currency, incoterm: customs.incoterm } };
}
function summary(p, base, duplicate) { return { ok: true, duplicate: !!duplicate, trackingNumber: p.tracking_number, token: p.token, trackUrl: `${base}/t/${p.token}` }; }
const pickupView = k => ({ id: k.id, ref: k.ref, status: k.status, statusLabel: PK_LABEL[k.status], type: k.location_type, contactName: k.contact_name, contactPhone: k.contact_phone, address: k.address, city: k.city, postal: k.postal, country: k.country, date: k.pickup_date, slot: k.slot,
  packages: k.package_count, instructions: k.instructions, driverId: k.driver_id, attempt: k.attempt, failureReason: k.failure_reason, createdAt: new Date(k.created_at).getTime(), updatedAt: new Date(k.updated_at).getTime() });

// ---------- admin: pickup management ----------
async function listPickups({ status, date }) {
  const where = [], params = [];
  if (status && status !== 'all') { if (status === 'open') where.push("k.status IN ('requested','confirmed','assigned','enroute','rescheduled')"); else if (PK_LABEL[status]) { params.push(status); where.push(`k.status = $${params.length}`); } }
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) { params.push(date); where.push(`k.pickup_date = $${params.length}`); }
  const rows = (await db.query(`SELECT k.*, d.name AS driver_name, COALESCE((SELECT json_agg(json_build_object('id', p.id, 'tracking', p.tracking_number, 'recipient', p.recipient_name, 'service', p.service_code, 'total', p.quote_total, 'currency', p.quote_currency) ORDER BY p.id) FROM parcels p WHERE p.pickup_id = k.id), '[]') AS parcels
    FROM pickups k LEFT JOIN drivers d ON d.id = k.driver_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY k.pickup_date, k.slot, k.id LIMIT 500`, params)).rows;
  const counts = Object.fromEntries((await db.query('SELECT status, count(*)::int AS n FROM pickups GROUP BY status')).rows.map(r => [r.status, r.n]));
  const week = (await db.query("SELECT pickup_date::text AS d, slot, count(*)::int AS n FROM pickups WHERE pickup_date BETWEEN $1::date AND $1::date + 6 AND status <> 'failed' GROUP BY 1,2", [dateStr()])).rows;
  const S = await rates.getSettings();
  return { pickups: rows.map(k => ({ ...pickupView(k), driverName: k.driver_name || null, parcels: k.parcels })), counts, week, today: dateStr(), slots: String(S.pickup_slots).split(','), capacity: S.pickup_capacity, failReasons: FAIL_REASONS };
}
async function pickupDetail(id) {
  const k = (await db.query('SELECT k.*, d.name AS driver_name FROM pickups k LEFT JOIN drivers d ON d.id = k.driver_id WHERE k.id = $1', [id])).rows[0]; if (!k) throw http(404, 'Pickup not found');
  const ev = (await db.query('SELECT e.*, d.name AS driver_name FROM pickup_events e LEFT JOIN drivers d ON d.id = e.driver_id WHERE e.pickup_id = $1 ORDER BY e.id', [id])).rows.map(e => ({ id: e.id, status: e.status, label: PK_LABEL[e.status], actor: e.actor, note: e.note, reason: e.reason, driverName: e.driver_name, at: new Date(e.occurred_at).getTime() }));
  const parcels = (await db.query('SELECT id, tracking_number, recipient_name, status FROM parcels WHERE pickup_id = $1 ORDER BY id', [id])).rows.map(p => ({ id: p.id, tracking: p.tracking_number, recipient: p.recipient_name, status: p.status }));
  return { pickup: { ...pickupView(k), driverName: k.driver_name || null }, events: ev, parcels };
}
const FROM = { confirm: ['requested', 'rescheduled'], assign: ['requested', 'confirmed', 'rescheduled', 'assigned'], enroute: ['assigned'], picked_up: ['assigned', 'enroute'], failed: ['requested', 'confirmed', 'assigned', 'enroute', 'rescheduled'], reschedule: ['requested', 'confirmed', 'assigned', 'enroute', 'failed', 'rescheduled'] };
const TO = { confirm: 'confirmed', assign: 'assigned', enroute: 'enroute', picked_up: 'picked_up', failed: 'failed', reschedule: 'rescheduled' };
async function pickupAction(id, body, actor, base) {
  body = body || {}; const action = String(body.action || ''); if (!TO[action]) throw http(400, 'Unknown action');
  const note = clean(body.note, 300) || null, reqId = clean(body.requestId, 60);
  const res = await db.tx(async c => {
    const k = (await c.query('SELECT * FROM pickups WHERE id = $1 FOR UPDATE', [id])).rows[0]; if (!k) throw http(404, 'Pickup not found');
    if (reqId && (await c.query('SELECT 1 FROM pickup_events WHERE event_id = $1', [`pkreq:${id}:${reqId}`])).rowCount) return { ok: true, duplicate: true, pickup: pickupView(k) };
    if (!FROM[action].includes(k.status)) throw http(409, `Cannot ${action.replace('_', ' ')}: the pickup is already "${PK_LABEL[k.status]}"`);
    const to = TO[action]; let driverId = k.driver_id, date = k.pickup_date, slot = k.slot, attempt = k.attempt, reason = null, driverName = null;
    if (action === 'assign') { const d = (await c.query('SELECT id, name FROM drivers WHERE id = $1 AND active', [parseInt(body.driverId, 10) || 0])).rows[0]; if (!d) throw http(400, 'Choose a pickup person'); driverId = d.id; driverName = d.name; if (k.status === 'assigned' && k.driver_id === d.id) throw http(409, 'This pickup is already assigned to that person'); }
    if (action === 'failed') { reason = clean(body.reason, 120); if (!reason) throw http(400, 'Choose or enter the reason the pickup failed'); }
    if (action === 'reschedule') {
      date = clean(body.date, 10); slot = clean(body.slot, 20); await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['pickup:' + date]);
      const sl = await slots(date, c); const s = sl.slots.find(x => x.slot === slot); if (!s || (!s.available && !(date === k.pickup_date && slot === k.slot))) throw http(409, 'Choose an available date and slot'); attempt = k.attempt + 1; driverId = null; reason = clean(body.reason, 120) || null;
    }
    const up = (await c.query('UPDATE pickups SET status=$2, driver_id=$3, pickup_date=$4, slot=$5, attempt=$6, failure_reason=$7, updated_at=now() WHERE id=$1 RETURNING *', [id, to, driverId, date, slot, attempt, action === 'failed' ? reason : (action === 'reschedule' ? k.failure_reason : null)])).rows[0];
    await c.query('INSERT INTO pickup_events(event_id, pickup_id, status, actor, driver_id, note, reason) VALUES ($1,$2,$3,$4,$5,$6,$7)', [reqId ? `pkreq:${id}:${reqId}` : `pkev:${id}:${to}:${crypto.randomUUID()}`, id, to, actor, driverId, note || (driverName ? 'Assigned to ' + driverName : null), reason]);
    await c.query('INSERT INTO audit_logs(actor, action, entity, detail) VALUES ($1,$2,$3,$4)', [actor, 'pickup.' + action, up.ref, JSON.stringify({ from: k.status, to, driverId, date, slot, reason })]);
    const parcels = (await c.query('SELECT * FROM parcels WHERE pickup_id = $1', [id])).rows;
    for (const p of parcels) {
      await addEvent(c, { eventId: `pk:${id}:${p.id}:${to}:${attempt}:${crypto.randomUUID().slice(0, 8)}`, parcelId: p.id, kind: 'pickup', status: null, attempt, actor, note, reason, detail: to });
      const base0 = `pkn:${id}:${attempt}:${to}`, x = { date, slot, reason: reason || up.failure_reason }, sender = { to: { phone: p.sender_phone, email: p.sender_email } };
      if (to === 'confirmed') await notify.queue(c, p, base0, 'pickup_confirmed', base, { ...x, ...sender });
      if (to === 'rescheduled') await notify.queue(c, p, base0, 'pickup_rescheduled', base, { ...x, ...sender });
      if (to === 'failed') await notify.queue(c, p, base0, 'pickup_failed', base, { ...x, ...sender });
      if (to === 'picked_up') { await c.query("UPDATE parcels SET status_at = now(), updated_at = now() WHERE id = $1", [p.id]); await notify.queue(c, p, base0, 'pickup_done', base, { ...x, ...sender }); await notify.queue(c, p, base0 + ':rcv', 'dispatched', base); }
    }
    return { ok: true, pickup: pickupView(up) };
  });
  svc.changed('pickup', id); return res;
}
// ---------- driver: my pickups ----------
// A driver sees the pickups assigned to them (to collect from the sender), plus what they finished in the last 24 hours.
async function driverPickups(driverId) {
  const rows = (await db.query(`SELECT k.*, COALESCE((SELECT json_agg(json_build_object('tracking', p.tracking_number, 'recipient', p.recipient_name) ORDER BY p.id) FROM parcels p WHERE p.pickup_id = k.id), '[]'::json) AS parcels
    FROM pickups k WHERE k.driver_id = $1 AND (k.status IN ('assigned','enroute') OR (k.status IN ('picked_up','failed') AND k.updated_at > now() - interval '24 hours'))
    ORDER BY (k.status IN ('picked_up','failed')), k.pickup_date, k.slot, k.id`, [driverId])).rows;
  return rows.map(k => ({ ...pickupView(k), parcels: k.parcels }));
}
async function driverPickupAction(driver, id, body, base) {
  body = body || {}; const action = String(body.action || '');
  if (!['enroute', 'picked_up', 'failed'].includes(action)) throw http(400, 'Unknown action');
  const k = (await db.query('SELECT driver_id FROM pickups WHERE id = $1', [id])).rows[0];
  if (!k || k.driver_id !== driver.id) throw http(404, 'This pickup is not assigned to you');
  return pickupAction(id, { action, reason: body.reason, note: body.note, requestId: body.requestId }, driver.name, base);
}
module.exports = { driverPickups, driverPickupAction, party, trackingNo, pickupView, EMAIL_RE, LOCATION_TYPES, isDate, slots, createBooking, listPickups, pickupDetail, pickupAction, FAIL_REASONS };
