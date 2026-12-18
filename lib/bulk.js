'use strict';
// Customer bulk booking: one CSV or Excel file, many domestic parcels, one shared pickup.
// The file is validated and priced row by row (nothing is saved), then booked in a single transaction.
// The server recomputes every price at booking time, so the client can never choose a price.
const crypto = require('crypto');
const db = require('./db');
const rates = require('./rates');
const notify = require('./notify');
const svc = require('./service');
const manifest = require('./manifest');
const B = require('./bookings');
const customersLib = require('./customers');
const { dateStr } = require('./time');
const { addEvent, clean, http } = svc;

const MAX_ROWS = 200;
const ALIASES = {
  recipient: ['recipientname', 'recipient', 'name', 'consignee', 'customername', 'receiver', 'receivername'], phone: ['recipientphone', 'phone', 'mobile', 'tel', 'phonenumber', 'receiverphone'], email: ['recipientemail', 'email', 'emailaddress', 'receiveremail'],
  address: ['address', 'streetaddress', 'deliveryaddress', 'street'], city: ['city', 'town'], postal: ['postal', 'postalcode', 'zip', 'zipcode', 'postcode'], weight: ['weightkg', 'weight', 'kg'],
  contents: ['contents', 'description', 'item', 'parcel', 'goods'], declared: ['declaredvalue', 'value', 'goodsvalue'], service: ['service', 'servicelevel', 'speed'], reference: ['reference', 'orderref', 'orderid', 'ref', 'order', 'orderno'],
  instructions: ['deliveryinstructions', 'instructions', 'note', 'notes'], length: ['lengthcm', 'length'], width: ['widthcm', 'width'], height: ['heightcm', 'height']
};
const REQUIRED = [['recipient', 'recipient_name'], ['phone', 'recipient_phone'], ['email', 'recipient_email'], ['address', 'address'], ['city', 'city'], ['postal', 'postal_code'], ['weight', 'weight_kg']];
const SERVICES = { standard: 'dom_std', normal: 'dom_std', regular: 'dom_std', express: 'dom_exp', urgent: 'dom_exp', bulk: 'bulk', business: 'bulk' };

async function sharedContext(sender, date, S) {
  sender = sender || {}; const city = clean(sender.city, 60), postal = clean(sender.postal, 12).toUpperCase();
  if (!city || !postal) throw http(400, 'Enter the pickup city and postal code first');
  const today = dateStr(); date = date && B.isDate(date) ? date : today;
  return { city, postal, date, today, country: S.home_country };
}
// Validate and price rows. `rows` use the canonical keys (recipient, phone, email, address, city, postal, weight, ...) plus _row.
async function evaluate(rows, ctx, S) {
  const valid = [], rejected = [], refs = new Map(), cand = [];
  for (const r of rows) {
    const probs = [], row = r._row || 0, f = k => clean(r[k], k === 'address' || k === 'instructions' ? 250 : 120);
    const recipient = f('recipient'), phone = f('phone'), email = f('email').toLowerCase(), address = f('address'), city = clean(r.city, 60), postal = clean(r.postal, 12).toUpperCase();
    if (!recipient) probs.push('Recipient name is missing'); if (!address) probs.push('Address is missing'); if (!city) probs.push('City is missing'); if (!postal) probs.push('Postal code is missing');
    else if (!/^[A-Z0-9][A-Z0-9 -]{1,11}$/.test(postal)) probs.push(`Postal code "${postal}" is not valid`);
    if (phone.replace(/\D/g, '').length < 7) probs.push(phone ? `Phone "${phone}" looks too short` : 'Phone number is missing');
    if (!B.EMAIL_RE.test(email)) probs.push(email ? `Email "${email}" is not valid` : 'Email is missing');
    const w = Number(String(r.weight == null ? '' : r.weight).replace(/[^\d.]/g, '')); if (!(w > 0) || w > 30) probs.push(r.weight ? `Weight "${r.weight}" must be more than 0 and at most 30 kg` : 'Weight is missing');
    const dims = ['length', 'width', 'height'].map(k => (r[k] === '' || r[k] == null ? null : Number(r[k]))); if (dims.some(d => d != null) && dims.some(d => !(d > 0) || d > 300)) probs.push('Length, width and height must all be filled in, each 1 to 300 cm');
    const dec = r.declared === '' || r.declared == null ? null : Number(String(r.declared).replace(/[^\d.]/g, '')); if (dec != null && (!isFinite(dec) || dec < 0 || dec > 1e7)) probs.push(`Declared value "${r.declared}" is not valid`);
    const sv = clean(r.service, 20).toLowerCase(); if (sv && !SERVICES[sv]) probs.push(`Service "${sv}" must be standard, express or bulk`);
    const ref = clean(r.reference, 60); if (ref) { if (refs.has(ref.toLowerCase())) probs.push(`Duplicate reference "${ref}" (also row ${refs.get(ref.toLowerCase())})`); else refs.set(ref.toLowerCase(), row); }
    if (probs.length) { rejected.push({ row, message: probs.join('; ') }); continue; }
    cand.push({ row, recipient, phone, email, address, city, postal, weight: w, dims: dims[0] == null ? null : dims, contents: f('contents') || 'Parcel', declared: dec, service: sv ? SERVICES[sv] : null, reference: ref, instructions: f('instructions'), raw: r });
  }
  const cache = new Map(), n = cand.length;
  for (const c of cand) {
    const code = c.service || (n >= 5 ? 'bulk' : 'dom_std'), pk = { type: 'custom', qty: 1, weightKg: c.weight, ...(c.dims ? { length: c.dims[0], width: c.dims[1], height: c.dims[2] } : {}) }, key = JSON.stringify([c.weight, c.dims, c.postal, c.city, c.declared]);
    let q = cache.get(key);
    if (!q) { try { q = await rates.quote({ origin: { country: ctx.country, city: ctx.city, postal: ctx.postal }, destination: { country: ctx.country, city: c.city, postal: c.postal }, packages: [pk], pickup: false, declaredValue: c.declared, shipDate: ctx.date, batchSize: n }, ctx.today); } catch (e) { rejected.push({ row: c.row, message: e.message }); continue; } cache.set(key, q); }
    const s = q.services.find(x => x.code === code);
    if (!s) { const u = q.unavailable.find(x => x.code === code); rejected.push({ row: c.row, message: `${(u && u.name) || code} is not available: ${u ? u.reasons.join(', ') : 'service not available for this parcel'}` }); continue; }
    valid.push({ ...c, serviceCode: s.code, serviceName: s.name, price: s.total, currency: s.currency, eta: s.estimatedDelivery, remote: q.remoteArea });
  }
  valid.sort((a, b) => a.row - b.row); rejected.sort((a, b) => a.row - b.row);
  const sum = Math.round(valid.reduce((a, x) => a + x.price, 0) * 100) / 100, fee = valid.length ? S.pickup_fee : 0;
  return { valid, rejected, summary: { count: valid.length, parcelsTotal: sum, pickupFee: fee, total: Math.round((sum + fee) * 100) / 100, currency: S.currency } };
}
const rowOut = x => ({ row: x.row, recipient: x.recipient, city: x.city, postal: x.postal, weightKg: x.weight, service: x.serviceName, serviceCode: x.serviceCode, price: x.price, currency: x.currency, eta: x.eta, remote: x.remote, reference: x.reference || null, raw: x.raw });

async function preview(input) {
  input = input || {}; const S = await rates.getSettings(), ctx = await sharedContext(input.sender, clean(input.pickupDate, 10), S);
  if (!input.data && input.csv == null) throw http(400, 'Choose a CSV or Excel file');
  const t = await manifest.readTable({ filename: input.filename, data: input.data, csv: input.csv }, { aliases: ALIASES, required: REQUIRED, maxRows: MAX_ROWS });
  if (!t.rows.length) throw http(400, 'The file has no parcel rows');
  const ev = await evaluate(t.rows, ctx, S);
  return { filename: t.filename, total: t.rows.length, maxRows: MAX_ROWS, valid: ev.valid.map(rowOut), rejected: ev.rejected, summary: ev.summary };
}

async function createBulk(input, base, customerId) {
  input = input || {}; const key = clean(input.requestId, 64); if (key.length < 8) throw http(400, 'Missing request id');
  const prior = (await db.query('SELECT * FROM bulk_batches WHERE request_key = $1', [key])).rows[0]; if (prior) return await batchResult(prior, base, true);
  const S = await rates.getSettings(), sender = B.party(input.sender, 'Sender', 'both'); sender.country = S.home_country;
  sender.postal = sender.postal || clean(input.sender && input.sender.postal, 12).toUpperCase(); if (!sender.postal) throw http(400, 'Sender: enter the postal code');
  const P = input.pickup || {}, type = B.LOCATION_TYPES.includes(P.type) ? P.type : null; if (!type) throw http(400, 'Choose the pickup location type');
  const pdate = clean(P.date, 10), pslot = clean(P.slot, 20), contactName = clean(P.contactName, 100) || sender.name, contactPhone = clean(P.contactPhone, 30) || sender.phone;
  if (contactPhone.replace(/\D/g, '').length < 7) throw http(400, 'Enter a valid pickup contact phone number');
  const rows = (Array.isArray(input.rows) ? input.rows : []).slice(0, MAX_ROWS).map(x => ({ ...(x && x.raw ? x.raw : x), _row: Number(x && (x.row || (x.raw && x.raw._row))) || 0 }));
  if (!rows.length) throw http(400, 'There are no parcels to book. Upload and check your file first.');
  const ctx = await sharedContext(sender, pdate, S), ev = await evaluate(rows, ctx, S);
  if (!ev.valid.length) throw http(400, 'None of the rows are valid. Fix the file and upload it again.');
  if (ev.rejected.length && input.skipInvalid !== true) throw http(400, `${ev.rejected.length} row${ev.rejected.length > 1 ? 's have' : ' has'} problems. Fix the file, or choose to book only the valid rows.`);
  const out = await db.tx(async c => {
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['pickup:' + pdate]);
    const sl = await B.slots(pdate, c), slot = sl.slots.find(x => x.slot === pslot); if (!slot || !slot.available) throw http(409, slot && slot.reason === 'Full' ? 'That pickup slot is full. Please choose another.' : 'Choose an available pickup time slot');
    const d6 = dateStr().slice(2).replace(/-/g, ''), pref = 'PU-' + d6 + '-' + crypto.randomBytes(3).toString('hex').toUpperCase(), bref = 'BK-' + d6 + '-' + crypto.randomBytes(3).toString('hex').toUpperCase();
    const pu = (await c.query(`INSERT INTO pickups(ref, location_type, contact_name, contact_phone, address, city, postal, country, pickup_date, slot, package_count, instructions) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [pref, type, contactName, contactPhone, sender.address, sender.city, sender.postal, sender.country, pdate, pslot, ev.valid.length, clean(P.instructions, 300) || null])).rows[0];
    const b = (await c.query(`INSERT INTO bulk_batches(ref, request_key, filename, total_rows, booked_count, skipped_count, pickup_id, sender_name, sender_phone, sender_email, currency, parcels_total, pickup_fee) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [bref, key, clean(input.filename, 120) || null, rows.length, ev.valid.length, ev.rejected.length, pu.id, sender.name, sender.phone, sender.email, ev.summary.currency, ev.summary.parcelsTotal, ev.summary.pickupFee])).rows[0];
    await c.query("INSERT INTO pickup_events(event_id, pickup_id, status, actor, note) VALUES ($1,$2,'requested','customer',$3)", [`pkev:${pu.id}:requested:1`, pu.id, `Pickup requested for bulk booking ${bref} (${ev.valid.length} parcels)`]);
    const made = [];
    for (const v of ev.valid) {
      let par = null;
      for (let i = 0; i < 6 && !par; i++) {
        par = (await c.query(`INSERT INTO parcels(tracking_number, token, shop, recipient_name, recipient_phone, recipient_email, address, description, weight_kg, delivery_date, status, source, booking_key, service_code, quote_total, quote_currency, shipment_type,
            sender_name, sender_phone, sender_email, origin_city, dest_city, origin_country, dest_country, delivery_instructions, declared_value, pickup_id, batch_id, order_ref)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'imported','booking',$11,$12,$13,$14,'domestic',$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26) ON CONFLICT (tracking_number) DO NOTHING RETURNING *`,
          [B.trackingNo(), crypto.randomBytes(16).toString('base64url'), sender.name, v.recipient, v.phone, v.email, `${v.address}, ${v.city} ${v.postal}`, v.contents, v.weight, v.eta.from, `${key}:${v.row}`, v.serviceCode, v.price, v.currency,
            sender.name, sender.phone, sender.email, sender.city, v.city, sender.country, sender.country, v.instructions || null, v.declared, pu.id, b.id, v.reference || null])).rows[0];
      }
      if (!par) throw http(500, 'Could not generate a tracking number. Please try again.');
      await addEvent(c, { eventId: `booking:${par.id}`, parcelId: par.id, kind: 'booking', status: 'imported', actor: 'customer', note: `Booked ${v.serviceName} (bulk ${bref})` });
      await notify.queue(c, par, `booking:${par.id}:rcv`, 'booked_receiver', base);
      made.push(par);
    }
    let invoice = null;
    if (customerId) {
      await c.query('UPDATE bulk_batches SET customer_id = $2 WHERE id = $1', [b.id, customerId]); await c.query('UPDATE parcels SET customer_id = $2 WHERE batch_id = $1', [b.id, customerId]);
      const cu = (await c.query('SELECT name, email FROM customers WHERE id = $1', [customerId])).rows[0];
      const lines = ev.valid.map((v, i) => ({ description: `${made[i].tracking_number}: ${v.serviceName}, to ${v.recipient}, ${v.city}`, amount: v.price })); if (ev.summary.pickupFee) lines.push({ description: `Doorstep pickup (once for bulk booking ${bref})`, amount: ev.summary.pickupFee });
      invoice = await customersLib.createInvoice(c, customerId, { batchId: b.id, currency: ev.summary.currency, dueDate: pdate, lines, billTo: { name: cu.name, email: cu.email, address: `${sender.address}, ${sender.city} ${sender.postal}`, country: sender.country } });
    }
    await notify.queue(c, made[0], `bulk:${b.id}`, 'bulk_booked', base, { ref: bref, count: made.length, date: pdate, slot: pslot, noLink: true, to: { phone: sender.phone, email: sender.email } });
    await c.query('INSERT INTO audit_logs(actor, action, entity, detail) VALUES ($1,$2,$3,$4)', ['customer', 'bulk.create', bref, JSON.stringify({ count: made.length, skipped: ev.rejected.length, total: ev.summary.total })]);
    return { b, pu, invoice };
  });
  svc.changed('booking', out.b.id);
  const res = await batchResult(out.b, base, false, out.pu); if (out.invoice) res.invoice = { id: out.invoice.id, number: out.invoice.number }; return res;
}
async function batchResult(b, base, duplicate, pu) {
  pu = pu || (b.pickup_id ? (await db.query('SELECT * FROM pickups WHERE id = $1', [b.pickup_id])).rows[0] : null);
  const ps = (await db.query('SELECT tracking_number, token, recipient_name, dest_city, quote_total, quote_currency, service_code, order_ref FROM parcels WHERE batch_id = $1 ORDER BY id', [b.id])).rows;
  return { ok: true, duplicate: !!duplicate, ref: b.ref, count: b.booked_count, skipped: b.skipped_count, currency: b.currency, parcelsTotal: Number(b.parcels_total), pickupFee: Number(b.pickup_fee), total: Math.round((Number(b.parcels_total) + Number(b.pickup_fee)) * 100) / 100,
    pickup: pu && B.pickupView(pu), parcels: ps.map(p => ({ trackingNumber: p.tracking_number, recipient: p.recipient_name, city: p.dest_city, price: Number(p.quote_total), service: p.service_code, reference: p.order_ref, trackUrl: `${base}/t/${p.token}` })) };
}
module.exports = { preview, createBulk, MAX_ROWS };
