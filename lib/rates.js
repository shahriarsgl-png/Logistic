'use strict';
// Configurable shipping rate engine. Prices and transit times are INDICATIVE ESTIMATES calculated from
// administrator-managed tables (ship_services, ship_rates, ship_countries) and settings. Nothing here is a carrier quote.
// A carrier adapter (DHL / FedEx / UPS) can later be added by implementing the same quote() result shape.
const db = require('./db');
const http = (status, message) => Object.assign(new Error(message), { status });

const DEFAULTS = { home_country: 'KR', currency: 'USD', dim_divisor: 5000, fuel_pct: 10, remote_fee: 4, pickup_fee: 2.5, customs_fee: 8, round_step: 0.5, remote_prefixes: '63', max_packages: 50, pickup_slots: '09:00-12:00,12:00-15:00,15:00-18:00', pickup_capacity: 20, pickup_days: '1,2,3,4,5,6' };
const SETTING_RULES = {
  home_country: v => /^[A-Z]{2}$/.test(v), currency: v => /^[A-Z]{3}$/.test(v), dim_divisor: v => v >= 1000 && v <= 10000, fuel_pct: v => v >= 0 && v <= 100,
  remote_fee: v => v >= 0 && v <= 1000, pickup_fee: v => v >= 0 && v <= 1000, customs_fee: v => v >= 0 && v <= 1000, round_step: v => [0.1, 0.5, 1].includes(v),
  remote_prefixes: v => /^[A-Za-z0-9, ]{0,80}$/.test(v), max_packages: v => v >= 1 && v <= 200,
  pickup_slots: v => /^\d{2}:\d{2}-\d{2}:\d{2}(,\d{2}:\d{2}-\d{2}:\d{2}){0,7}$/.test(v), pickup_capacity: v => Number.isInteger(v) && v >= 1 && v <= 500, pickup_days: v => /^[0-6](,[0-6]){0,6}$/.test(v)
};
const NUMERIC = new Set(['dim_divisor', 'fuel_pct', 'remote_fee', 'pickup_fee', 'customs_fee', 'round_step', 'max_packages', 'pickup_capacity']);
const PACKAGE_TYPES = [['document', 'Document / envelope'], ['small', 'Small box'], ['medium', 'Medium box'], ['large', 'Large box'], ['custom', 'Custom size']];
const DISCLAIMER = 'Indicative estimate only, not a carrier quote. Final price and delivery time are confirmed at booking. Duties and import taxes are set by the destination country and are not included.';
const r2 = n => Math.round(n * 100) / 100;

async function getSettings() {
  const rows = (await db.query("SELECT key, value FROM settings WHERE key LIKE 'rate.%'")).rows, s = { ...DEFAULTS };
  for (const r of rows) { const k = r.key.slice(5); if (k in DEFAULTS) s[k] = NUMERIC.has(k) ? Number(r.value) : r.value; }
  return s;
}
async function publicMeta() {
  const s = await getSettings();
  const countries = (await db.query('SELECT code, name, supported FROM ship_countries WHERE supported ORDER BY name')).rows;
  const services = (await db.query('SELECT code, name, scope, tier, description, pickup_available, min_packages, max_kg_per_pkg FROM ship_services WHERE active ORDER BY sort, code')).rows
    .map(x => ({ code: x.code, name: x.name, scope: x.scope, tier: x.tier, description: x.description, pickup: x.pickup_available, minPackages: x.min_packages, maxKg: x.max_kg_per_pkg }));
  return { currency: s.currency, homeCountry: s.home_country, divisor: s.dim_divisor, packageTypes: PACKAGE_TYPES, countries, services, maxPackages: s.max_packages, disclaimer: DISCLAIMER };
}
const clean = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
function place(p, label) {
  p = p || {}; const country = clean(p.country, 2).toUpperCase(), city = clean(p.city, 60), postal = clean(p.postal, 12).toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) throw http(400, `${label}: choose a country`);
  if (!city) throw http(400, `${label}: enter a city`);
  if (!/^[A-Z0-9][A-Z0-9 -]{1,11}$/.test(postal)) throw http(400, `${label}: enter a valid postal code`);
  return { country, city, postal };
}
function addBusinessDays(from, n) { const d = new Date(from + 'T00:00:00Z'); let left = n; while (left > 0) { d.setUTCDate(d.getUTCDate() + 1); const w = d.getUTCDay(); if (w !== 0 && w !== 6) left--; } return d.toISOString().slice(0, 10); }
function nextBusinessDay(date) { const d = new Date(date + 'T00:00:00Z'); while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); }

async function quote(input, today) {
  input = input || {}; const S = await getSettings();
  const origin = place(input.origin, 'Origin'), dest = place(input.destination, 'Destination');
  const cs = (await db.query('SELECT * FROM ship_countries WHERE code = ANY($1)', [[origin.country, dest.country]])).rows, byCode = Object.fromEntries(cs.map(c => [c.code, c]));
  const oc = byCode[origin.country], dc = byCode[dest.country];
  if (!oc || !oc.supported) throw http(400, `We do not ship from ${origin.country} yet`); if (!dc || !dc.supported) throw http(400, `We do not ship to ${dest.country} yet`);
  const domestic = origin.country === dest.country;
  let zone = 0; if (!domestic) zone = origin.country === S.home_country ? dc.zone : dest.country === S.home_country ? oc.zone : Math.max(oc.zone, dc.zone);
  // packages
  const raw = Array.isArray(input.packages) ? input.packages : []; if (!raw.length) throw http(400, 'Add at least one package'); if (raw.length > S.max_packages) throw http(400, `A single request can have at most ${S.max_packages} package lines`);
  const pk = raw.map((p, i) => {
    const n = i + 1, w = Number(p.weightKg), qty = p.qty == null || p.qty === '' ? 1 : Number(p.qty), dims = ['length', 'width', 'height'].map(k => (p[k] === '' || p[k] == null ? null : Number(p[k])));
    if (!(w > 0) || w > 1000) throw http(400, `Package ${n}: enter the weight in kg (more than 0)`);
    if (!Number.isInteger(qty) || qty < 1 || qty > 500) throw http(400, `Package ${n}: quantity must be a whole number from 1 to 500`);
    const some = dims.some(d => d != null); if (some && dims.some(d => !(d > 0) || d > 300)) throw http(400, `Package ${n}: length, width and height must each be 1 to 300 cm`);
    const vol = some ? (dims[0] * dims[1] * dims[2]) / S.dim_divisor : 0;
    return { n, type: clean(p.type, 20) || 'custom', actual: w, vol: r2(vol), qty, dims: some ? dims : null };
  });
  const totalQty = Math.max(pk.reduce((a, p) => a + p.qty, 0), Math.min(Number(input.batchSize) || 0, 1000)), declared = input.declaredValue == null || input.declaredValue === '' ? null : Number(input.declaredValue);
  if (declared != null && (!(declared >= 0) || declared > 1e7)) throw http(400, 'Declared value is not valid');
  let shipDate = clean(input.shipDate, 10) || today; if (!/^\d{4}-\d{2}-\d{2}$/.test(shipDate) || isNaN(new Date(shipDate))) throw http(400, 'Shipment date is not valid');
  if (shipDate < today) throw http(400, 'Shipment date cannot be in the past'); if (shipDate > addBusinessDays(today, 90)) throw http(400, 'Shipment date is too far ahead (max about 90 days)');
  const pickup = !!input.pickup, step = S.round_step, up = x => Math.ceil(x / step - 1e-9) * step;
  const remoteDomestic = domestic && S.remote_prefixes.split(',').map(x => x.trim().toUpperCase()).filter(Boolean).some(px => dest.postal.replace(/[ -]/g, '').startsWith(px));
  const remote = domestic ? remoteDomestic : dc.remote;
  const services = (await db.query('SELECT * FROM ship_services ORDER BY sort, code')).rows, rates = (await db.query('SELECT * FROM ship_rates WHERE zone = $1', [zone])).rows, rate = Object.fromEntries(rates.map(r => [r.service_code, r]));
  const results = [], unavailable = [];
  for (const sv of services) {
    if (!sv.active) continue; const why = [];
    if (sv.scope === 'domestic' && !domestic) why.push('Domestic shipments only'); if (sv.scope === 'international' && domestic) why.push('International shipments only');
    if ((dc.blocked_services || []).includes(sv.code) || (oc.blocked_services || []).includes(sv.code)) why.push('Not available for this country');
    if (!rate[sv.code] && !why.length) why.push('No rate configured for this route');
    if (totalQty < sv.min_packages) why.push(`Requires at least ${sv.min_packages} packages`);
    const over = pk.find(p => p.actual > Number(sv.max_kg_per_pkg)); if (over) why.push(`Package ${over.n} is over the ${sv.max_kg_per_pkg} kg limit`);
    if (why.length) { unavailable.push({ code: sv.code, name: sv.name, reasons: why }); continue; }
    const rt = rate[sv.code]; let chargeable = 0;
    for (const p of pk) chargeable += up(sv.use_volumetric ? Math.max(p.actual, p.vol) : p.actual) * p.qty;
    const weightCharge = rt.base_fee + rt.per_kg * chargeable, subtotal = Math.max(weightCharge, rt.min_charge), items = [{ label: 'Base and weight charge', amount: r2(subtotal) }];
    const fuel = r2(subtotal * S.fuel_pct / 100); items.push({ label: `Fuel surcharge (${S.fuel_pct}%)`, amount: fuel });
    let total = subtotal + fuel;
    if (remote && S.remote_fee > 0) { items.push({ label: 'Remote area surcharge', amount: S.remote_fee }); total += S.remote_fee; }
    if (pickup && sv.pickup_available && S.pickup_fee > 0) { items.push({ label: 'Doorstep pickup fee', amount: S.pickup_fee }); total += S.pickup_fee; }
    if (!domestic && S.customs_fee > 0) { items.push({ label: 'Customs handling fee', amount: S.customs_fee }); total += S.customs_fee; }
    const start = nextBusinessDay(shipDate);
    const notes = []; if (pickup && !sv.pickup_available) notes.push('Doorstep pickup is not available for this service. Drop-off is required.');
    if (!domestic) notes.push('Duties and import taxes are assessed by the destination customs authority and are not included.');
    results.push({ code: sv.code, name: sv.name, tier: sv.tier, description: sv.description, scope: domestic ? 'domestic' : 'international', currency: S.currency, total: r2(total), breakdown: items, chargeableKg: r2(chargeable),
      transit: { min: rt.transit_min, max: rt.transit_max, unit: 'business days' }, estimatedDelivery: { from: addBusinessDays(start, rt.transit_min), to: addBusinessDays(start, rt.transit_max) },
      pickupAvailable: sv.pickup_available, customs: domestic ? null : { applicable: true, declaredValue: declared, note: 'Customs documents are required. Duties and taxes are payable to the destination customs authority.' }, notes });
  }
  return { indicative: true, disclaimer: DISCLAIMER, domestic, zone, route: { origin: { ...origin, country_name: oc.name }, destination: { ...dest, country_name: dc.name } }, currency: S.currency, divisor: S.dim_divisor,
    packages: pk.map(p => ({ line: p.n, type: p.type, quantity: p.qty, actualKg: p.actual, volumetricKg: p.vol })), totalPackages: totalQty, shipDate, pickupRequested: pickup, remoteArea: !!remote, services: results, unavailable };
}

// ---------- administration ----------
async function audit(actor, action, entity, detail) { await db.query('INSERT INTO audit_logs(actor, action, entity, detail) VALUES ($1,$2,$3,$4)', [actor, action, entity || null, detail ? JSON.stringify(detail) : null]); }
async function adminConfig() {
  return { settings: await getSettings(), services: (await db.query('SELECT * FROM ship_services ORDER BY sort, code')).rows, rates: (await db.query('SELECT * FROM ship_rates ORDER BY service_code, zone')).rows,
    countries: (await db.query('SELECT * FROM ship_countries ORDER BY name')).rows, audit: (await db.query("SELECT id, actor, action, entity, detail, created_at FROM audit_logs ORDER BY id DESC LIMIT 25")).rows };
}
async function saveSettings(actor, body) {
  const out = {};
  for (const [k, raw] of Object.entries(body || {})) {
    if (!(k in SETTING_RULES)) throw http(400, `Unknown setting ${k}`);
    const val = NUMERIC.has(k) ? Number(raw) : String(raw == null ? '' : raw).trim();
    const v = k === 'home_country' || k === 'currency' ? val.toUpperCase() : val;
    if ((NUMERIC.has(k) && !isFinite(v)) || !SETTING_RULES[k](v)) throw http(400, `Invalid value for ${k}`);
    out[k] = v;
  }
  if (!Object.keys(out).length) throw http(400, 'Nothing to save');
  for (const [k, v] of Object.entries(out)) await db.query('INSERT INTO settings(key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', ['rate.' + k, String(v)]);
  await audit(actor, 'rate.settings.update', null, out); return { ok: true, settings: await getSettings() };
}
const num = (v, lo, hi, label) => { const n = Number(v); if (!isFinite(n) || n < lo || n > hi) throw http(400, `${label} must be between ${lo} and ${hi}`); return n; };
async function saveService(actor, code, body) {
  const cur = (await db.query('SELECT * FROM ship_services WHERE code = $1', [code])).rows[0]; if (!cur) throw http(404, 'Service not found'); body = body || {};
  const s = { name: body.name == null ? cur.name : clean(body.name, 60), active: body.active == null ? cur.active : !!body.active, pickup_available: body.pickupAvailable == null ? cur.pickup_available : !!body.pickupAvailable,
    use_volumetric: body.useVolumetric == null ? cur.use_volumetric : !!body.useVolumetric, max_kg_per_pkg: body.maxKg == null ? cur.max_kg_per_pkg : num(body.maxKg, 0.1, 1000, 'Max weight'), min_packages: body.minPackages == null ? cur.min_packages : num(body.minPackages, 1, 1000, 'Minimum packages') };
  if (!s.name) throw http(400, 'Service name is required');
  await db.tx(async c => {
    await c.query('UPDATE ship_services SET name=$2, active=$3, pickup_available=$4, use_volumetric=$5, max_kg_per_pkg=$6, min_packages=$7 WHERE code=$1', [code, s.name, s.active, s.pickup_available, s.use_volumetric, s.max_kg_per_pkg, s.min_packages]);
    for (const r of Array.isArray(body.rates) ? body.rates : []) {
      const z = num(r.zone, 0, 9, 'Zone'), base = num(r.baseFee, 0, 100000, 'Base fee'), pkg = num(r.perKg, 0, 100000, 'Price per kg'), min = num(r.minCharge, 0, 100000, 'Minimum charge'), tmin = num(r.transitMin, 0, 120, 'Transit min'), tmax = num(r.transitMax, 0, 120, 'Transit max');
      if (tmax < tmin) throw http(400, 'Transit max must be at least transit min');
      await c.query(`INSERT INTO ship_rates(service_code, zone, base_fee, per_kg, min_charge, transit_min, transit_max) VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT (service_code, zone) DO UPDATE SET base_fee=EXCLUDED.base_fee, per_kg=EXCLUDED.per_kg, min_charge=EXCLUDED.min_charge, transit_min=EXCLUDED.transit_min, transit_max=EXCLUDED.transit_max`, [code, Math.round(z), base, pkg, min, Math.round(tmin), Math.round(tmax)]);
    }
    await c.query('INSERT INTO audit_logs(actor, action, entity, detail) VALUES ($1,$2,$3,$4)', [actor, 'rate.service.update', code, JSON.stringify({ ...s, rates: body.rates || [] })]);
  });
  return { ok: true };
}
async function saveCountry(actor, code, body) {
  const cur = (await db.query('SELECT * FROM ship_countries WHERE code = $1', [code])).rows[0]; if (!cur) throw http(404, 'Country not found'); body = body || {};
  const zone = body.zone == null ? cur.zone : Math.round(num(body.zone, 1, 9, 'Zone')), blocked = Array.isArray(body.blockedServices) ? body.blockedServices.map(x => clean(x, 20)).filter(Boolean).slice(0, 20) : cur.blocked_services;
  const sup = body.supported == null ? cur.supported : !!body.supported, rem = body.remote == null ? cur.remote : !!body.remote, note = body.note == null ? cur.note : clean(body.note, 200) || null;
  await db.query('UPDATE ship_countries SET zone=$2, supported=$3, remote=$4, blocked_services=$5, note=$6 WHERE code=$1', [code, zone, sup, rem, blocked, note]);
  await audit(actor, 'rate.country.update', code, { zone, supported: sup, remote: rem, blocked, note }); return { ok: true };
}
module.exports = { quote, publicMeta, adminConfig, saveSettings, saveService, saveCountry, getSettings, DEFAULTS };
