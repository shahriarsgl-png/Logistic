// End-to-end check of the success measures. Usage: node scripts/selftest.js [baseUrl]
// Start the server first (npm start). Uses the demo seed (driver Minjun Kim, PIN 1111).
const BASE = process.argv[2] || 'http://localhost:' + (process.env.PORT || 3000);
const PW = process.env.DISPATCHER_PASSWORD || 'dispatch123';
let fails = 0;
const check = (name, ok, extra = '') => { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (extra ? '  ' + extra : '')); if (!ok) fails++; };
async function call(path, { method = 'GET', body, token } = {}) {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}
(async () => {
  const disp = (await call('/api/login', { method: 'POST', body: { role: 'dispatcher', password: PW } })).json.token;
  const drv = (await call('/api/login', { method: 'POST', body: { role: 'driver', driverId: 'D1', pin: '1111' } })).json.token;
  check('logins work', !!disp && !!drv);
  check('wrong PIN rejected', (await call('/api/login', { method: 'POST', body: { role: 'driver', driverId: 'D1', pin: '0000' } })).status === 401);

  const ref = 'TEST-' + Date.now(), row = { shop: 'Test Shop', order_ref: ref, customer: 'Test Customer', phone: '010-1', email: 't@example.com', address: '1 Test Rd', parcel: 'Box', driver: 'Minjun Kim', due: '23:59' };
  const imp1 = (await call('/api/manifest', { method: 'POST', token: disp, body: { rows: [row] } })).json;
  const imp2 = (await call('/api/manifest', { method: 'POST', token: disp, body: { rows: [row] } })).json;
  check('manifest import adds the stop', imp1.added === 1);
  check('re-import is idempotent (no duplicate stop)', imp2.added === 0 && imp2.skipped === 1);

  const board = (await call('/api/board', { token: disp })).json, stop = board.stops.find(s => s.orderRef === ref);
  const ev = (id, status, at) => call('/api/events', { method: 'POST', token: drv, body: { eventId: id, stopId: stop.id, status, at } });
  const t0 = Date.now(), a = await ev('e1-' + ref, 'out_for_delivery', t0 - 120000);
  const b = await ev('e1-' + ref, 'out_for_delivery', t0 - 120000), c = await ev('e1-' + ref, 'out_for_delivery', t0 - 120000);
  check('duplicate driver update applied once', a.json.applied === true && b.json.duplicate && c.json.duplicate);
  const d = await ev('e2-' + ref, 'delivered', t0 - 60000);
  check('delivered applied', d.json.stop.status === 'delivered');
  const late = await ev('e3-' + ref, 'out_for_delivery', t0 - 90000);
  check('late (out-of-order) update cannot undo delivered', late.json.stop.status === 'delivered' && late.json.applied === false);
  const d2 = await ev('e2-' + ref, 'delivered', t0 - 60000);
  check('replayed delivered is a duplicate', d2.json.duplicate === true);

  const notifs = (await call('/api/notifications', { token: disp })).json.filter(n => n.stopId === stop.id);
  const keys = notifs.map(n => n.status + n.channel);
  check('exactly one message per status and channel', notifs.length === 6 && new Set(keys).size === 6, `(${notifs.length} messages)`);

  const t = await call('/api/track/' + stop.token);
  check('public tracking page data works without login', t.status === 200 && t.json.status === 'delivered' && !('address' in t.json) && !('phone' in t.json));
  check('unknown tracking link returns 404', (await call('/api/track/nope')).status === 404);
  check('driver cannot read dispatcher board', (await call('/api/board', { token: drv })).status === 401);

  const rep = (await call('/api/report', { token: disp })).json;
  check('report shows suppressed duplicates and no duplicate notifications', rep.reliability.duplicateEventsSuppressed >= 3 && rep.reliability.duplicateNotifications === 0);
  console.log(fails ? `\n${fails} check(s) FAILED` : '\nAll checks passed'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
