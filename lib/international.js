'use strict';
// International shipments (export from the home country): customs declaration and the shipment milestones.
// Milestones are entered by staff (there is no carrier integration), so the tracking page says who reported them.
const db = require('./db');
const notify = require('./notify');
const svc = require('./service');
const { addEvent, clean, http } = svc;

const CONTENT_TYPES = { gift: 'Gift', commercial: 'Commercial goods (sold)', sample: 'Commercial sample', documents: 'Documents', personal: 'Personal effects', return_repair: 'Return or repair' };
const INCOTERMS = { DAP: 'Receiver pays any duties and taxes on delivery', DDP: 'Sender pays duties and taxes (billed after customs clearance)' };
// Goods we cannot carry. Matched against item descriptions, this is a first screen only, not a legal check.
const RESTRICTED = /\b(weapon|firearm|gun|ammunition|ammo|explosive|firework|gunpowder|flammable|gasoline|petrol|lighter fluid|aerosol|lithium( ion)? batter\w*|loose batter\w*|drug|narcotic|cannabis|marijuana|cocaine|heroin|meth|counterfeit|fake (passport|id|money)|cash|banknote|currency|live (animal|insect)|human remains|radioactive|poison|toxic)\b/i;

const MILESTONES = {
  export_processing: 'Export processing', departed_origin: 'Departed origin country', in_transit: 'In transit', arrived_destination: 'Arrived in destination country', customs_clearance: 'Customs clearance in progress',
  customs_hold: 'Held by customs', customs_cleared: 'Cleared customs', handed_local: 'Handed to local delivery partner', delivery_failed: 'Delivery attempt failed', delivered: 'Delivered', returned: 'Returned to sender'
};
const HOLD_REASONS = ['Additional documents required', 'Duties or taxes unpaid', 'Inspection by customs', 'Contents need clarification', 'Other'];
const FAIL_REASONS = ['Receiver not available', 'Incorrect address', 'Receiver refused the parcel', 'Other'];
const NOTIFY = new Set(['departed_origin', 'customs_hold', 'customs_cleared', 'delivery_failed', 'delivered', 'returned']);
// Allowed next milestones. After a customs hold the shipment resumes at the stage it was held at.
const NEXT = { null: ['export_processing'], export_processing: ['departed_origin', 'customs_hold'], departed_origin: ['in_transit', 'arrived_destination'], in_transit: ['arrived_destination'], arrived_destination: ['customs_clearance'],
  customs_clearance: ['customs_cleared', 'customs_hold'], customs_cleared: ['handed_local'], handed_local: ['delivered', 'delivery_failed'], delivery_failed: ['handed_local', 'returned'], delivered: [], returned: [] };

function nextOptions(stage, resume) { if (stage === 'customs_hold') return [...(resume ? [resume] : []), 'returned']; return NEXT[stage == null ? 'null' : stage] || []; }

// ---------- customs declaration ----------
function validateCustoms(input, homeCurrency) {
  const c = input || {}; if (!CONTENT_TYPES[c.contentType]) throw http(400, 'Customs: choose what kind of shipment this is');
  const incoterm = c.incoterm == null || c.incoterm === '' ? 'DAP' : String(c.incoterm); if (!INCOTERMS[incoterm]) throw http(400, 'Customs: choose who pays duties and taxes');
  if (c.accepted !== true) throw http(400, 'Customs: please confirm that the declaration is true and complete');
  const raw = Array.isArray(c.items) ? c.items : []; if (!raw.length) throw http(400, 'Customs: list at least one item'); if (raw.length > 10) throw http(400, 'Customs: at most 10 item lines per booking');
  const items = raw.map((it, i) => {
    const n = i + 1, description = clean(it && it.description, 80), qty = Number(it && it.qty), unit = Number(it && it.unitValue), origin = clean(it && it.originCountry, 2).toUpperCase() || 'KR', hs = clean(it && it.hsCode, 12);
    if (description.length < 2) throw http(400, `Customs item ${n}: describe the item`); if (RESTRICTED.test(description)) throw http(400, `Customs item ${n}: "${description}" looks like an item we cannot carry. Please check the restricted goods list.`);
    if (!Number.isInteger(qty) || qty < 1 || qty > 999) throw http(400, `Customs item ${n}: quantity must be a whole number from 1 to 999`);
    if (!isFinite(unit) || unit < 0 || unit > 1e6) throw http(400, `Customs item ${n}: enter the value of one unit`);
    if (!/^[A-Z]{2}$/.test(origin)) throw http(400, `Customs item ${n}: enter the country of origin`); if (hs && !/^\d{4}([.\d]{0,8})$/.test(hs)) throw http(400, `Customs item ${n}: the HS code should be 4 to 10 digits`);
    return { description, qty, unitValue: Math.round(unit * 100) / 100, originCountry: origin, hsCode: hs || null };
  });
  const total = Math.round(items.reduce((a, x) => a + x.qty * x.unitValue, 0) * 100) / 100;
  if (c.contentType !== 'documents' && total <= 0) throw http(400, 'Customs: the total value must be more than 0. Use "Gift" with its real value if nothing is sold.');
  if (total > 1e7) throw http(400, 'Customs: the total value is too high');
  const tax = clean(c.receiverTaxId, 40) || null; if (c.contentType === 'commercial' && !tax) throw http(400, 'Customs: commercial goods need the receiver tax or VAT number');
  return { contentType: c.contentType, incoterm, currency: homeCurrency, total, items, receiverTaxId: tax };
}
async function insertCustoms(c, parcelId, d) {
  await c.query('INSERT INTO customs_declarations(parcel_id, content_type, incoterm, currency, total_value, items, receiver_tax_id) VALUES ($1,$2,$3,$4,$5,$6,$7)', [parcelId, d.contentType, d.incoterm, d.currency, d.total, JSON.stringify(d.items), d.receiverTaxId]);
}
const customsView = r => r && ({ contentType: r.content_type, contentLabel: CONTENT_TYPES[r.content_type], incoterm: r.incoterm, incotermLabel: INCOTERMS[r.incoterm], currency: r.currency, totalValue: Number(r.total_value), items: r.items, receiverTaxId: r.receiver_tax_id });

// ---------- milestones ----------
async function stageInfo(c, parcelId) {
  const rows = (await c.query("SELECT detail FROM parcel_events WHERE parcel_id = $1 AND kind = 'milestone' AND applied ORDER BY id", [parcelId])).rows.map(r => r.detail);
  const stage = rows.length ? rows[rows.length - 1] : null; let resume = null;
  if (stage === 'customs_hold') for (let i = rows.length - 2; i >= 0; i--) if (rows[i] !== 'customs_hold') { resume = rows[i]; break; }
  return { stage, resume, history: rows };
}
async function milestone(parcelId, body, actor, base) {
  body = body || {}; const code = String(body.code || ''); if (!MILESTONES[code]) throw http(400, 'Unknown milestone');
  const note = clean(body.note, 300) || null, reqId = clean(body.requestId, 60);
  const out = await db.tx(async c => {
    const p = (await c.query('SELECT * FROM parcels WHERE id = $1 FOR UPDATE', [parcelId])).rows[0]; if (!p) throw http(404, 'Parcel not found');
    if (p.shipment_type !== 'international') throw http(400, 'Milestones apply to international shipments only');
    if (reqId && (await c.query('SELECT 1 FROM parcel_events WHERE event_id = $1', [`ms:${parcelId}:${reqId}`])).rowCount) return { ok: true, duplicate: true, stage: p.intl_stage };
    if (!p.pickup_id || !(await c.query("SELECT 1 FROM pickups WHERE id = $1 AND status = 'picked_up'", [p.pickup_id])).rowCount) throw http(409, 'The parcel has not been collected from the sender yet');
    const { stage, resume } = await stageInfo(c, parcelId), allowed = nextOptions(stage, resume);
    if (!allowed.includes(code)) throw http(409, stage ? `"${MILESTONES[code]}" cannot follow "${MILESTONES[stage]}". Next steps: ${allowed.map(x => MILESTONES[x]).join(', ') || 'none, the shipment is complete'}` : `The first step must be "${MILESTONES.export_processing}"`);
    let reason = null;
    if (code === 'customs_hold') { reason = clean(body.reason, 120); if (!reason) throw http(400, 'Choose or enter the reason for the customs hold'); }
    if (code === 'delivery_failed') { reason = clean(body.reason, 120); if (!reason) throw http(400, 'Choose or enter the reason the delivery failed'); }
    await addEvent(c, { eventId: reqId ? `ms:${parcelId}:${reqId}` : `ms:${parcelId}:${code}:${require('crypto').randomUUID()}`, parcelId, kind: 'milestone', status: null, actor, note, reason, detail: code });
    const sets = ['intl_stage = $2', 'updated_at = now()'], params = [parcelId, code];
    if (code === 'delivered') sets.push("status = 'delivered'", 'status_at = now()', 'failure_reason = NULL');
    if (code === 'returned') sets.push("status = 'failed'", 'status_at = now()', "failure_reason = 'Returned to sender'");
    await c.query(`UPDATE parcels SET ${sets.join(', ')} WHERE id = $1`, params);
    await c.query('INSERT INTO audit_logs(actor, action, entity, detail) VALUES ($1,$2,$3,$4)', [actor, 'intl.milestone', p.tracking_number, JSON.stringify({ code, reason, note })]);
    if (NOTIFY.has(code)) {
      const x = { milestone: code, label: MILESTONES[code], reason }, ev = `msn:${parcelId}:${code}:${(await c.query("SELECT count(*)::int n FROM parcel_events WHERE parcel_id = $1 AND kind = 'milestone' AND detail = $2", [parcelId, code])).rows[0].n}`;
      await notify.queue(c, p, ev, 'intl_update', base, { ...x, to: { phone: p.sender_phone, email: p.sender_email } });
      if (code === 'delivered' || code === 'customs_hold') await notify.queue(c, p, ev + ':rcv', 'intl_update', base, x);
    }
    return { ok: true, stage: code, label: MILESTONES[code] };
  });
  svc.changed('milestone', parcelId); return out;
}

// ---------- read models ----------
async function trackInfo(c, p) {
  const d = customsView((await c.query('SELECT * FROM customs_declarations WHERE parcel_id = $1', [p.id])).rows[0]), { stage, resume } = await stageInfo(c, p.id);
  let hold = null; if (stage === 'customs_hold') { const e = (await c.query("SELECT reason, note FROM parcel_events WHERE parcel_id = $1 AND kind = 'milestone' AND detail = 'customs_hold' ORDER BY id DESC LIMIT 1", [p.id])).rows[0]; hold = { reason: e && e.reason, note: e && e.note }; }
  const cs = (await c.query('SELECT code, name FROM ship_countries WHERE code = ANY($1)', [[p.origin_country, p.dest_country]])).rows, nm = Object.fromEntries(cs.map(x => [x.code, x.name]));
  return { stage, stageLabel: stage ? MILESTONES[stage] : null, hold, customs: d && { contentLabel: d.contentLabel, incoterm: d.incoterm, incotermLabel: d.incotermLabel, currency: d.currency, totalValue: d.totalValue, items: d.items.map(i => ({ description: i.description, qty: i.qty, unitValue: i.unitValue, originCountry: i.originCountry })) },
    from: { city: p.origin_city, country: p.origin_country, countryName: nm[p.origin_country] || p.origin_country }, to: { city: p.dest_city, country: p.dest_country, countryName: nm[p.dest_country] || p.dest_country }, resume };
}
async function adminInfo(id) {
  const p = (await db.query('SELECT * FROM parcels WHERE id = $1', [id])).rows[0]; if (!p || p.shipment_type !== 'international') return null;
  const t = await trackInfo(db, p), collected = !!(p.pickup_id && (await db.query("SELECT 1 FROM pickups WHERE id = $1 AND status = 'picked_up'", [p.pickup_id])).rowCount);
  const full = customsView((await db.query('SELECT * FROM customs_declarations WHERE parcel_id = $1', [id])).rows[0]);
  return { ...t, customs: full, collected, next: collected ? nextOptions(t.stage, t.resume).map(code => ({ code, label: (t.stage === 'customs_hold' && code !== 'returned' ? 'Resume: ' : '') + MILESTONES[code], needsReason: code === 'customs_hold' || code === 'delivery_failed' })) : [], holdReasons: HOLD_REASONS, failReasons: FAIL_REASONS };
}
async function list({ stage } = {}) {
  const rows = (await db.query(`SELECT p.id, p.tracking_number, p.sender_name, p.recipient_name, p.origin_city, p.dest_city, p.origin_country, p.dest_country, p.service_code, p.intl_stage, p.status, p.pickup_id, p.created_at, p.quote_total, p.quote_currency,
      (SELECT k.status FROM pickups k WHERE k.id = p.pickup_id) AS pickup_status, (SELECT total_value FROM customs_declarations d WHERE d.parcel_id = p.id) AS declared, (SELECT content_type FROM customs_declarations d WHERE d.parcel_id = p.id) AS ctype
    FROM parcels p WHERE p.shipment_type = 'international' ORDER BY p.id DESC LIMIT 300`)).rows;
  const out = rows.map(p => ({ id: p.id, tracking: p.tracking_number, sender: p.sender_name, recipient: p.recipient_name, from: `${p.origin_city}, ${p.origin_country}`, to: `${p.dest_city}, ${p.dest_country}`, service: p.service_code, stage: p.intl_stage, stageLabel: p.intl_stage ? MILESTONES[p.intl_stage] : (p.pickup_status === 'picked_up' ? 'Collected, awaiting export processing' : 'Waiting for pickup'), collected: p.pickup_status === 'picked_up', declared: Number(p.declared), currency: p.quote_currency, ctype: CONTENT_TYPES[p.ctype] || null, delivered: p.status === 'delivered', createdAt: new Date(p.created_at).getTime() }));
  const counts = { all: out.length, hold: out.filter(x => x.stage === 'customs_hold').length, transit: out.filter(x => ['export_processing', 'departed_origin', 'in_transit', 'arrived_destination', 'customs_clearance', 'customs_cleared', 'handed_local', 'delivery_failed'].includes(x.stage)).length, waiting: out.filter(x => !x.stage).length, done: out.filter(x => x.stage === 'delivered' || x.stage === 'returned').length };
  const f = stage === 'hold' ? x => x.stage === 'customs_hold' : stage === 'transit' ? x => ['export_processing', 'departed_origin', 'in_transit', 'arrived_destination', 'customs_clearance', 'customs_cleared', 'handed_local', 'delivery_failed'].includes(x.stage) : stage === 'waiting' ? x => !x.stage : stage === 'done' ? x => x.stage === 'delivered' || x.stage === 'returned' : () => true;
  return { shipments: out.filter(f), counts };
}
module.exports = { CONTENT_TYPES, INCOTERMS, MILESTONES, HOLD_REASONS, FAIL_REASONS, RESTRICTED, validateCustoms, insertCustoms, milestone, trackInfo, adminInfo, list, customsView };
