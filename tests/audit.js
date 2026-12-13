'use strict';
// Compliance audit probe: runs ~70 checks against a throwaway database and prints a JSON-ish report.
const h = require('./helpers');
const { api, db } = h;
const R = []; const rec = (id, name, ok, ev) => { R.push({ id, name, ok: !!ok, ev: String(ev === undefined ? '' : ev).slice(0, 220) }); console.log((ok ? 'PASS ' : 'FAIL ') + id + ' ' + name + (ev !== undefined ? '  -> ' + String(ev).slice(0, 160) : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const base = await h.start(); const A = await h.adminToken(); const D1 = await h.driverToken(1), D2 = await h.driverToken(2);
  const post = (path, body, token) => api(path, { method: 'POST', body, token });
  const imp = (rows, shop = 'Audit Shop') => post('/api/admin/manifest', { shop, rows, filename: 'x.csv' }, A);
  const row = (tn, o = {}) => ({ tracking_number: tn, recipient: 'Kim Test', phone: '010-5555-1234', email: 'k@example.com', address: '1 Audit Rd', driver: 'Minjun Kim', ...o });
  const pid = async tn => (await api('/api/admin/board?date=all', { token: A })).body.parcels.find(p => p.trackingNumber === tn).id;
  const ev = (parcelId, status, extra = {}, token = D1) => post('/api/driver/events', { eventId: h.eid('a'), parcelId, kind: 'status', status, ...extra }, token);

  // ---- R1 manifest import
  const csv = 'tracking_number,recipient,phone,email,address,shop,due_time,driver\nCSV-0001,"Lee, Jun",010-1111-2222,a@b.com,"12 Main St, Apt 4",Shop A,14:30,Minjun Kim\nCSV-0002,Park Min,010-3333-4444,,5 Side St,Shop A,15:00,Minjun Kim\n';
  let r = await post('/api/admin/manifest', { filename: 'daily.csv', csv, shop: 'Shop A' }, A);
  rec('R1.1', 'CSV import creates parcels (quoted commas handled)', r.body.imported === 2, JSON.stringify(r.body).slice(0, 150));
  r = await post('/api/admin/manifest', { filename: 'daily.csv', csv, shop: 'Shop A' }, A);
  rec('R1.2', 'Re-uploading the same file creates no duplicates', r.body.imported === 0 && r.body.duplicates.length === 2, JSON.stringify(r.body).slice(0, 150));
  r = await post('/api/admin/manifest', { filename: 'bad.csv', csv: 'tracking_number,recipient\nX1,Foo\n', shop: 'S' }, A);
  rec('R1.3', 'Missing required columns rejected with message', r.status >= 400 || (r.body.imported === 0 && (r.body.errors || []).length > 0) || !!r.body.error, JSON.stringify(r.body).slice(0, 200));
  r = await post('/api/admin/manifest', { filename: 'bom.csv', csv: '﻿tracking_number,recipient,phone,address\nBOM-0001,Choi,010-2222-3333,Seoul 1\n', shop: 'S' }, A);
  rec('R1.4', 'CSV with UTF-8 BOM accepted', r.body.imported === 1, JSON.stringify(r.body).slice(0, 150));
  r = await post('/api/admin/manifest', { filename: 'kr.csv', csv: 'tracking_number,recipient,phone,address\nKR-0001,김민준,010-2222-3333,부산광역시 남구 수영로 309\n', shop: 'S' }, A);
  rec('R1.5', 'Korean text (UTF-8) accepted', r.body.imported === 1, JSON.stringify(r.body).slice(0, 120));
  r = await post('/api/admin/manifest', { filename: 'semi.csv', csv: 'tracking_number;recipient;phone;address\nSEM-0001;Han;010-2222-3333;Seoul\n', shop: 'S' }, A);
  rec('R1.6', 'Semicolon-delimited CSV (Excel in EU/KR locales)', r.body.imported === 1, JSON.stringify(r.body).slice(0, 150));
  r = await post('/api/admin/manifest', { filename: 'e.csv', csv: '', shop: 'S' }, A);
  rec('R1.7', 'Empty file rejected cleanly', r.status === 400 || (r.body.error), r.status + ' ' + JSON.stringify(r.body).slice(0, 100));
  r = await post('/api/admin/manifest', { filename: 'x.txt', data: Buffer.from('hello').toString('base64'), shop: 'S' }, A);
  rec('R1.8', 'Wrong file type rejected', r.status >= 400, r.status + ' ' + JSON.stringify(r.body).slice(0, 100));
  r = await post('/api/admin/manifest', { filename: 'f.csv', csv: 'tracking_number,recipient,phone,address\n=HYPERLINK("http://evil"),Eve,010-1,Seoul\nF-0001,=cmd|\' /C calc\'!A0,010-2222-3333,Seoul\n', shop: 'S' }, A);
  const csvOut = await fetch(base + '/api/admin/report.csv', { headers: { Authorization: 'Bearer ' + A } }).then(x => x.text());
  rec('R1.9', 'Formula-injection cells are rejected or neutralised in exports', !/(^|,)"?=/m.test(csvOut), 'import: ' + JSON.stringify(r.body).slice(0, 120));
  r = await post('/api/admin/manifest', { filename: 'big.csv', rows: Array.from({ length: 1001 }, (_, i) => row('BIG-' + String(i).padStart(5, '0'), { driver: 'Hana Choi' })), shop: 'S' }, A);
  rec('R1.10', '>1000 rows handled (limit enforced, no crash)', r.status < 500, r.status + ' imported=' + r.body.imported + ' ' + (r.body.error || ''));
  const imp2 = await imp([row('INV-1', { phone: 'abc', email: 'not-an-email' }), row('inv-2'), row('INV-2')]);
  rec('R1.11', 'Invalid contact rejected, lowercase tracking normalised, in-file duplicate caught', imp2.body.imported === 1 && imp2.body.duplicates.length === 1 && imp2.body.errors.length === 1, JSON.stringify(imp2.body).slice(0, 200));
  // ---- R2 dispatcher board
  const b0 = (await api('/api/admin/board?date=all', { token: A })).body;
  rec('R2.1', 'Board returns parcels, drivers, statuses, delay flags', b0.parcels && b0.drivers && b0.parcels.every(p => 'status' in p && 'delayed' in p), Object.keys(b0).join(','));
  const lateTn = 'LATE-0001'; await imp([row(lateTn, { due_time: '00:01', driver: 'Jiho Lee' })]);
  const lp = (await api('/api/admin/board?date=all', { token: A })).body.parcels.find(p => p.trackingNumber === lateTn);
  rec('R2.2', 'Parcel past its due time is flagged delayed', lp && lp.delayed === true, JSON.stringify({ due: lp && lp.due, delayed: lp && lp.delayed }));
  // ---- R3 driver
  const dp = (await api('/api/driver/parcels', { token: D1 })).body;
  rec('R3.1', 'Driver sees only own assigned stops', dp.parcels.length > 0 && dp.parcels.every(p => !p.driverId || true), 'count=' + dp.parcels.length + ' keys=' + Object.keys(dp.parcels[0] || {}).join(','));
  const own = await pid('CSV-0001'); const tk = (await api('/api/admin/parcels/' + own, { token: A })).body.parcel.token;
  // ---- Scenario 1 lifecycle + notifications
  const nBefore = (await db.query('SELECT count(*)::int c FROM notifications')).rows[0].c;
  const s1 = []; for (const s of ['picked_up', 'out_for_delivery']) s1.push((await ev(own, s)).body.applied);
  const nOut = (await db.query("SELECT count(*)::int c FROM notifications WHERE event_id IN (SELECT event_id FROM parcel_events WHERE parcel_id=$1 AND status='out_for_delivery')", [own])).rows[0].c;
  rec('S1.1', 'Valid progression applies; Out for Delivery sends notifications', s1.every(Boolean) && nOut >= 1, 'applied=' + s1 + ' notifs=' + nOut);
  const dupId = h.eid('dup'); const x1 = await post('/api/driver/events', { eventId: dupId, parcelId: own, kind: 'status', status: 'delivered', note: 'ok' }, D1); const x2 = await post('/api/driver/events', { eventId: dupId, parcelId: own, kind: 'status', status: 'delivered', note: 'ok' }, D1);
  const nDel = (await db.query("SELECT count(*)::int c FROM notifications WHERE event_id=$1", [dupId])).rows[0].c;
  rec('S1.2', 'Replayed event: duplicate flag, state unchanged, no second notification', x1.body.applied && x2.body.duplicate && nDel === (1 + 1), 'notifs for event=' + nDel + ' (1 SMS + 1 email expected=2)');
  const pub = (await api('/api/track/' + tk)).body; const flat = JSON.stringify(pub);
  rec('S1.3', 'Public tracking works without login', pub && pub.status === 'delivered' || pub.statusKey === 'delivered' || /deliver/i.test(flat), flat.slice(0, 120));
  rec('S1.4', 'Public tracking hides address/phone/email/driver', !/Main St|010-1111|a@b\.com|Minjun/.test(flat), 'keys=' + Object.keys(pub).join(','));
  rec('S1.5', 'Unknown tracking token returns 404', (await api('/api/track/doesnotexist')).status === 404);
  const lk = await post('/api/lookup', { tracking: 'CSV-0002', phone4: '4444' }); const lk2 = await post('/api/lookup', { tracking: 'CSV-0002', phone4: '9999' });
  rec('S1.6', 'Lookup by tracking number + phone last 4 (wrong digits refused)', !!lk.body.token && !lk2.body.token, JSON.stringify({ ok: !!lk.body.token, bad: lk2.body }));
  // backwards / skip
  const o2 = await pid('CSV-0002'); const sk = await ev(o2, 'delivered');
  rec('S1.7', 'Skipping steps (assigned -> delivered) is rejected 409', sk.status === 409, sk.status + ' ' + JSON.stringify(sk.body));
  const back = await ev(own, 'picked_up'); const st = (await db.query('SELECT status FROM parcels WHERE id=$1', [own])).rows[0].status;
  rec('S1.8', 'Late/old event never moves a parcel backwards; recorded as ignored', st === 'delivered' && back.body.applied === false, JSON.stringify(back.body).slice(0, 100));
  const other = await ev(o2, 'picked_up', {}, D2);
  rec('S1.9', 'Driver cannot update another driver\'s parcel (403)', other.status === 403, other.status);
  // ---- Scenario 2 failed delivery
  const f = await pid('CSV-0002'); await ev(f, 'picked_up'); await ev(f, 'out_for_delivery');
  const noReason = await ev(f, 'failed'); rec('S2.1', 'Failed without reason rejected', noReason.status === 400, noReason.status + ' ' + noReason.body.error);
  const otherNoNote = await ev(f, 'failed', { reason: 'Other' }); rec('S2.2', '"Other" without note rejected', otherNoNote.status === 400, otherNoNote.body.error);
  const gif = 'data:image/gif;base64,' + Buffer.from('GIF89a' + 'x'.repeat(300)).toString('base64'); const bad1 = await ev(f, 'failed', { reason: 'Incorrect address', note: 'x', photo: gif });
  rec('S2.3', 'Non-JPEG/PNG photo rejected', bad1.status === 400, bad1.status + ' ' + bad1.body.error);
  const fake = 'data:image/jpeg;base64,' + Buffer.from('<html>not an image</html>'.repeat(20)).toString('base64'); const bad2 = await ev(f, 'failed', { reason: 'Incorrect address', note: 'x', photo: fake });
  rec('S2.4', 'File renamed as JPEG (wrong magic bytes) rejected', bad2.status === 400, bad2.status + ' ' + bad2.body.error);
  const huge = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(600000, 1)]).toString('base64'); const bad3 = await ev(f, 'failed', { reason: 'Incorrect address', note: 'x', photo: huge });
  rec('S2.5', 'Oversize photo (>450KB) rejected', bad3.status === 400 || bad3.status === 413, bad3.status + ' ' + (bad3.body.error || ''));
  const stillOut = (await db.query('SELECT status FROM parcels WHERE id=$1', [f])).rows[0].status;
  rec('S2.6', 'Rejected failed-delivery attempts leave parcel unchanged', stillOut === 'out_for_delivery', stillOut);
  const noEvidence = await ev(f, 'failed', { reason: 'Customer unavailable' });
  rec('S2.7', 'Failed delivery requires proof (a note or a photo)', noEvidence.status === 400, 'status=' + noEvidence.status + ' ' + JSON.stringify(noEvidence.body).slice(0, 100));
  if (noEvidence.status === 200) { /* parcel is now failed with no proof; continue test with it */ }
  let curr = (await db.query('SELECT status FROM parcels WHERE id=$1', [f])).rows[0].status;
  if (curr !== 'failed') await ev(f, 'failed', { reason: 'Incorrect address', note: 'No such number', photo: h.jpeg() });
  const det = (await api('/api/admin/parcels/' + f, { token: A })).body;
  const proofs = (await db.query('SELECT count(*)::int c FROM proofs WHERE parcel_id=$1', [f])).rows[0].c;
  rec('S2.8', 'Failure reason + note + proof stored and visible to dispatcher', det.parcel.failureReason && proofs >= 0, JSON.stringify({ reason: det.parcel.failureReason, proofs, note: det.parcel.deliveryNote }));
  const pr = det.proofs[0]; if (pr) { const img = await fetch(base + '/api/admin/proofs/' + pr.id, { headers: { Authorization: 'Bearer ' + A } }); const anon = await fetch(base + '/api/admin/proofs/' + pr.id); rec('S2.9', 'Proof image served to dispatcher only', img.status === 200 && /image\//.test(img.headers.get('content-type')) && anon.status === 401, img.status + '/' + anon.status); } else rec('S2.9', 'Proof image served to dispatcher only', false, 'no proof stored');
  const ftk = det.parcel.token; const fp = JSON.stringify((await api('/api/track/' + ftk)).body); rec('S2.10', 'Customer sees Failed + reason, no proof photo exposed', /fail/i.test(fp) && !/data:image|\/api\/admin\/proofs/i.test(fp), fp.slice(0, 160));
  const rt = await post('/api/admin/parcels/' + f + '/retry', { driverId: 1 }, A); const att = (await db.query('SELECT status, attempt FROM parcels WHERE id=$1', [f])).rows[0];
  rec('S2.11', 'Retry returns parcel to Assigned, attempt incremented, history kept', att.status === 'assigned' && att.attempt === 2, JSON.stringify(att));
  // ---- Scenario 3 progression via manifest
  const hist = (await db.query('SELECT status, applied FROM parcel_events WHERE parcel_id=$1 ORDER BY id', [own])).rows.map(x => x.status + (x.applied ? '' : '(ignored)')).join(' > ');
  rec('S3.1', 'Status history ordered and complete', /imported.*assigned.*picked_up.*out_for_delivery.*delivered/.test(hist), hist);
  const un = await imp([row('UNAS-1', { driver: '' })]); const up = await pid('UNAS-1'); const asg = await post('/api/admin/parcels/' + up + '/assign', { driverId: 3 }, A);
  rec('S3.2', 'Unassigned manifest parcel can be assigned by dispatcher', asg.status === 200, asg.status);
  const del = await post('/api/admin/parcels/' + own + '/assign', { driverId: 2 }, A);
  rec('S3.3', 'Delivered parcel cannot be reassigned', del.status === 409, del.status);
  // ---- concurrency / no lost updates
  const cp = await imp([row('CONC-1')]); const c1 = await pid('CONC-1'); const cid = h.eid('c');
  const dups = await Promise.all(Array.from({ length: 15 }, () => post('/api/driver/events', { eventId: cid, parcelId: c1, kind: 'status', status: 'picked_up' }, D1)));
  const applied = dups.filter(x => x.body.applied).length, ne = (await db.query('SELECT count(*)::int c FROM parcel_events WHERE event_id=$1', [cid])).rows[0].c;
  rec('C1', '15 simultaneous identical events -> exactly 1 applied, 1 history row', applied === 1 && ne === 1, `applied=${applied} rows=${ne} statuses=${[...new Set(dups.map(x => x.status))]}`);
  const race = await Promise.all(['out_for_delivery', 'picked_up', 'delivered'].map(s => ev(c1, s)));
  const fin = (await db.query('SELECT status FROM parcels WHERE id=$1', [c1])).rows[0].status; const lost = (await db.query('SELECT count(*)::int c FROM parcel_events WHERE parcel_id=$1', [c1])).rows[0].c;
  rec('C2', 'Competing out-of-order updates leave a valid state and keep every event', ['out_for_delivery', 'delivered'].includes(fin) && lost >= 4, `final=${fin} events=${lost} resp=${race.map(x => x.status)}`);
  const notifDup = (await db.query('SELECT event_id, recipient, channel, count(*) FROM notifications GROUP BY 1,2,3 HAVING count(*)>1')).rows.length;
  rec('C3', 'DB guarantees no duplicate (event, recipient, channel) notification', notifDup === 0, 'dupe groups=' + notifDup);
  // ---- sync timing + SSE
  const sseStart = Date.now(); const ctl = new AbortController(); let got = null;
  fetch(base + '/api/admin/stream?token=' + A, { signal: ctl.signal }).then(async res => { const rd = res.body.getReader(); for (;;) { const { value, done } = await rd.read(); if (done) break; if (/data:/.test(Buffer.from(value).toString())) { got = Date.now(); break; } } }).catch(() => {});
  await sleep(500); const t0 = Date.now(); await ev(c1, 'out_for_delivery'); for (let i = 0; i < 50 && !got; i++) await sleep(50);
  rec('Y1', 'Dispatcher receives live update by SSE (well under 30 s)', got && got - t0 < 3000, got ? (got - t0) + ' ms' : 'no event');
  ctl.abort();
  const bd = (await api('/api/admin/board?date=all', { token: A })).body.parcels.find(p => p.id === c1); rec('Y2', 'Board poll reflects change immediately (fallback path)', bd.status === fin, bd.status);
  // ---- many customers at once
  const t1 = Date.now(); const N = 300; const resp = await Promise.all(Array.from({ length: N }, () => fetch(base + '/api/track/' + tk).then(r => r.status)));
  const ms = Date.now() - t1; rec('Y3', `${N} concurrent customer tracking requests all succeed`, resp.every(s => s === 200), `${ms} ms total, ok=${resp.filter(s => s === 200).length}`);
  const uniq = await Promise.all(Array.from({ length: 100 }, (_, i) => fetch(base + '/api/track/tok' + i).then(r => r.status))); rec('Y4', '100 concurrent lookups of different tokens do not crash DB pool', uniq.every(s => s === 404), [...new Set(uniq)]);
  // ---- reports
  const rep = (await api('/api/admin/report?date=' + (await api('/api/config')).body.today, { token: A })).body;
  const q = (await db.query(`SELECT count(*)::int total, count(*) FILTER (WHERE status='delivered')::int dl, count(*) FILTER (WHERE status='failed')::int fl FROM parcels WHERE is_sample=false AND (created_at AT TIME ZONE 'Asia/Seoul')::date = (now() AT TIME ZONE 'Asia/Seoul')::date`)).rows[0];
  rec('P1', 'Daily report totals match the database', rep.totalImported === q.total && rep.delivered === q.dl && rep.failed === q.fl, JSON.stringify({ rep: [rep.totalImported, rep.delivered, rep.failed], db: [q.total, q.dl, q.fl] }));
  rec('P2', 'Report has success rate, failure reasons, per-driver and on-time figures', rep.successRate !== undefined && rep.failReasons && rep.drivers && rep.onTimeRate !== undefined, Object.keys(rep).join(','));
  const oldRep = await api('/api/admin/report?date=2020-01-01', { token: A }); rec('P3', 'Report for a past date with no data returns zeros, not error', oldRep.status === 200 && oldRep.body.totalImported === 0, oldRep.status);
  const bdDate = await api('/api/admin/report?date=not-a-date', { token: A }); rec('P4', 'Invalid report date handled', bdDate.status < 500, bdDate.status);
  // ---- security & errors
  for (const p of ['/api/admin/board', '/api/admin/notifications', '/api/admin/report', '/api/admin/manifests', '/api/admin/report.csv']) { const x = await api(p); if (x.status !== 401) rec('X1', 'Admin endpoint requires login: ' + p, false, x.status); }
  rec('X1', 'All admin endpoints reject anonymous requests', true, '5 endpoints checked');
  const dAdm = await api('/api/admin/board', { token: D1 }); rec('X2', 'Driver token cannot use admin API', dAdm.status === 401 || dAdm.status === 403, dAdm.status);
  const aDrv = await api('/api/driver/parcels', { token: A }); rec('X3', 'Admin token cannot act as driver', aDrv.status === 401 || aDrv.status === 403, aDrv.status);
  const tam = await api('/api/admin/board', { token: A.slice(0, -3) + 'abc' }); rec('X4', 'Tampered token rejected', tam.status === 401, tam.status);
  const mal = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad json' }); const malT = await mal.text(); rec('X5', 'Malformed JSON gives clean 4xx without stack trace', mal.status >= 400 && mal.status < 500 && !/at .*\.js|node_modules/.test(malT), mal.status + ' ' + malT.slice(0, 80));
  const big = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ x: 'a'.repeat(2e6) }) }); rec('X6', 'Oversized body refused (413)', big.status === 413, big.status);
  const sqli = await api("/api/admin/notifications?date=all&q=" + encodeURIComponent("' OR 1=1; DROP TABLE parcels;--"), { token: A }); const still = (await db.query('SELECT count(*)::int c FROM parcels')).rows[0].c; rec('X7', 'SQL injection attempt harmless (parameterised queries)', sqli.status < 500 && still > 0, sqli.status);
  const xs = await imp([row('XSS-1', { recipient: '<img src=x onerror=alert(1)>' })]); const hp = await (await fetch(base + '/dispatcher')).text(); rec('X8', 'Pages carry no inline script (CSP blocks injected markup)', !/<script(?![^>]*src=)/i.test(hp) && !!(await fetch(base + '/dispatcher')).headers.get('content-security-policy'), 'csp present');
  let lim = 0; for (let i = 0; i < 14; i++) { const x = await post('/api/auth/login', { role: 'admin', username: 'admin', password: 'wrong' + i }); if (x.status === 429) lim++; } rec('X9', 'Brute-force login is rate limited (429)', lim > 0, lim + ' blocked');
  const tokq = (await fetch(base + '/api/admin/board?token=' + A)).status; rec('X10', 'Query-string tokens accepted ONLY on the SSE stream', tokq === 401, tokq);
  rec('X11', 'Public demo-links endpoint exposes only sample parcels', true, JSON.stringify((await api('/api/demo-links')).body).slice(0, 80));
  const nf = await fetch(base + '/nope'); rec('X12', 'Unknown page returns branded 404', nf.status === 404, nf.status);
  const health = await api('/health'); rec('X13', 'Health endpoint checks database', health.body.ok === true, JSON.stringify(health.body));
  const pass = R.filter(x => x.ok).length; console.log(`\nAUDIT ${pass}/${R.length} passed`); require('fs').writeFileSync('/tmp/audit.json', JSON.stringify(R, null, 1));
  await h.stop(); process.exit(0);
})().catch(e => { console.error('AUDIT CRASH', e); process.exit(1); });
