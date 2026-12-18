'use strict';
const test = require('node:test'), assert = require('node:assert');
const h = require('./helpers');
const { dateStr } = require('../lib/time');
const pk = (o = {}) => ({ type: 'small', weightKg: 2, length: 20, width: 20, height: 20, ...o });
const q = (body) => h.api('/api/rates/quote', { method: 'POST', body: { shipDate: dateStr(), ...body } });
test('v8 rate engine: domestic, international, volumetric, bulk rules, validation, admin change reflected, audit log', async () => {
  const base = await h.start();
  try {
    const A = await h.adminToken();
    for (const pth of ['/', '/rates', '/services', '/domestic', '/international', '/business', '/ship', '/bulk', '/img/photos/hero.jpg', '/img/photos/services-hero.jpg']) { const r = await fetch(base + pth); assert.equal(r.status, 200, pth); }
    assert.ok(Array.isArray((await h.api('/api/photos')).body));
    const meta = (await h.api('/api/rates/meta')).body; assert.ok(meta.countries.length > 10 && meta.services.length >= 5 && meta.disclaimer.includes('Indicative'));
    // domestic: no login needed
    const dom = (await q({ origin: { country: 'KR', city: 'Busan', postal: '48058' }, destination: { country: 'KR', city: 'Seoul', postal: '04524' }, packages: [pk()] })).body;
    assert.equal(dom.domestic, true); assert.equal(dom.indicative, true);
    const codes = dom.services.map(s => s.code); assert.deepEqual(codes, ['dom_std', 'dom_exp']); assert.ok(dom.unavailable.some(u => u.code === 'bulk' && u.reasons.join().includes('5 packages')));
    const std = dom.services[0]; assert.equal(std.currency, 'USD'); assert.ok(std.total > 0); assert.ok(std.estimatedDelivery.from <= std.estimatedDelivery.to);
    // fuel surcharge arithmetic: base 3.20 + 0.60 x 2.0kg = 4.40 (above min 3.50), fuel 10% = 0.44, total 4.84
    assert.equal(std.chargeableKg, 2); assert.equal(std.total, 4.84);
    // volumetric: 50x40x30 = 60000 / 5000 = 12 kg beats 2 kg actual
    const vol = (await q({ origin: { country: 'KR', city: 'Busan', postal: '48058' }, destination: { country: 'KR', city: 'Seoul', postal: '04524' }, packages: [pk({ length: 50, width: 40, height: 30 })] })).body;
    assert.equal(vol.packages[0].volumetricKg, 12); assert.equal(vol.services[0].chargeableKg, 12);
    // remote area (Jeju postal prefix 63) adds the remote surcharge
    const jeju = (await q({ origin: { country: 'KR', city: 'Busan', postal: '48058' }, destination: { country: 'KR', city: 'Jeju', postal: '63100' }, packages: [pk()] })).body; assert.equal(jeju.remoteArea, true); assert.ok(jeju.services[0].total > std.total);
    // international: customs fee, no domestic services, delivery after pickup request
    const intl = (await q({ origin: { country: 'KR', city: 'Busan', postal: '48058' }, destination: { country: 'US', city: 'New York', postal: '10001' }, packages: [pk()], pickup: true, declaredValue: 120 })).body;
    assert.equal(intl.domestic, false); assert.deepEqual(intl.services.map(s => s.code), ['intl_eco', 'intl_exp']);
    assert.ok(intl.services[0].breakdown.some(b => b.label.includes('Customs'))); assert.ok(intl.services[0].breakdown.some(b => b.label.includes('pickup'))); assert.ok(intl.services[1].total > intl.services[0].total); assert.ok(intl.services[0].customs.note);
    // bulk: needs 5+ packages
    const bulk = (await q({ origin: { country: 'KR', city: 'Busan', postal: '48058' }, destination: { country: 'KR', city: 'Seoul', postal: '04524' }, packages: [pk({ qty: 20 })] })).body; assert.ok(bulk.services.some(s => s.code === 'bulk')); assert.equal(bulk.totalPackages, 20);
    // validation
    for (const bad of [{ packages: [] }, { packages: [pk({ weightKg: 0 })] }, { packages: [pk({ length: 0 })] }, { packages: [pk()], shipDate: '2001-01-01' }, { packages: [pk()], destination: { country: 'XX', city: 'A', postal: '12345' } }]) {
      const r = await q({ origin: { country: 'KR', city: 'Busan', postal: '48058' }, destination: { country: 'KR', city: 'Seoul', postal: '04524' }, ...bad }); assert.equal(r.status, 400, JSON.stringify(bad).slice(0, 60));
    }
    // admin only
    assert.equal((await h.api('/api/admin/rates/config')).status, 401); assert.equal((await h.api('/api/admin/rates/settings', { method: 'PUT', body: { fuel_pct: 50 } })).status, 401);
    assert.equal((await h.api('/api/admin/rates/settings', { method: 'PUT', token: A, body: { fuel_pct: 500 } })).status, 400, 'invalid value rejected');
    // TEST 7: change config, public calculator reflects it
    assert.equal((await h.api('/api/admin/rates/settings', { method: 'PUT', token: A, body: { fuel_pct: 20 } })).status, 200);
    const cfg = (await h.api('/api/admin/rates/config', { token: A })).body; const r = cfg.rates.find(x => x.service_code === 'dom_std' && x.zone === 0);
    assert.equal((await h.api('/api/admin/rates/services/dom_std', { method: 'PUT', token: A, body: { rates: [{ zone: 0, baseFee: 10, perKg: 1, minCharge: 0, transitMin: 4, transitMax: 5 }] } })).status, 200);
    const after = (await q({ origin: { country: 'KR', city: 'Busan', postal: '48058' }, destination: { country: 'KR', city: 'Seoul', postal: '04524' }, packages: [pk()] })).body.services[0];
    assert.equal(after.total, 14.4, '(10 + 1 x 2kg) x 1.20 = 14.40'); assert.equal(after.transit.min, 4); assert.ok(r.base_fee === 3.2);
    // disabling a service hides it; unsupported country rejected
    await h.api('/api/admin/rates/services/dom_exp', { method: 'PUT', token: A, body: { active: false } });
    assert.ok(!(await q({ origin: { country: 'KR', city: 'Busan', postal: '48058' }, destination: { country: 'KR', city: 'Seoul', postal: '04524' }, packages: [pk()] })).body.services.some(s => s.code === 'dom_exp'));
    await h.api('/api/admin/rates/countries/US', { method: 'PUT', token: A, body: { supported: false } });
    assert.equal((await q({ origin: { country: 'KR', city: 'Busan', postal: '48058' }, destination: { country: 'US', city: 'NYC', postal: '10001' }, packages: [pk()] })).status, 400);
    // audit trail written
    const logs = (await h.db.query("SELECT action FROM audit_logs ORDER BY id")).rows.map(x => x.action); assert.ok(logs.includes('rate.settings.update') && logs.includes('rate.service.update') && logs.includes('rate.country.update'));
  } finally { await h.stop(); }
});
