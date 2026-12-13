# SwiftRoute Logistic - Requirements Compliance Audit

Method: source review plus a probe script (`npm run audit`, 61 checks, real PostgreSQL 16), the backend suite (`npm test`, 7 tests), and a Playwright browser run (31 checks, strict CSP). A feature is PASS only when the whole workflow ran and its result was read back from the API or the database.
Not tested from here: the live Render URL (the audit sandbox cannot reach onrender.com). All results are for the same code running locally. Repeat the manual checklist (`docs/TEST_CHECKLIST.md`) on the live site before the demo.

## Defects found by the audit and fixed in this version
| # | Finding | Fix | File |
|---|---|---|---|
| 1 | A failed delivery was accepted with a reason only. No note and no photo meant no proof. | Server returns 400 unless a note or a photo is sent. The driver app checks it first, so a queued offline event is never rejected later. | `lib/service.js`, `public/driver.js` |
| 2 | Manifest column `due_time` (and `delivery_time`) was silently ignored. Parcels had no due time, so delay detection was off for those files. | Header aliases added. | `lib/manifest.js` |
| 3 | CSV saved with `;` or tab separators (some Excel locales) was refused. | Separator auto-detected from the header line. | `lib/manifest.js` |
| 4 | The report CSV export could carry spreadsheet formulas from partner data (`=`, `+`, `-`, `@`). | Such cells are prefixed with `'`. | `lib/service.js` |

## Compliance table
| # | Requirement | Current implementation | Evidence in source | Actual test result | Status | Required correction |
|---|---|---|---|---|---|---|
| 1 | Daily manifest import from partner shops | CSV/XLSX upload or single form; per-row validation; duplicates skipped; shop per file/row; parcels start as Manifest Imported, or Assigned when a driver is named | `lib/manifest.js`, `service.importManifest`, `/api/admin/manifest` | R1.1-R1.11: quoted commas, BOM, Korean text, `;` CSV, empty/wrong type/oversize rejected, 1000-row cap, re-upload creates 0 duplicates, XLSX covered in `npm test` | PASS | none |
| 2 | Dispatcher board: all drivers, stops, statuses, delays | Dashboard (KPIs, pipeline, per-driver route progress, live activity), Parcels table with filters, drawer with history | `public/admin.js`, `service.board` | R2.1 board payload; R2.2 past-due parcel flagged delayed; browser run opens the drawer | PASS | none |
| 3 | Driver view: today's stops, Delivered/Failed, proof by note or small photo | PIN login, today's stops plus overdue carry-over, Delivered/Failed sheets, reason list, note, photo shrunk to <=800 px | `public/driver.js`, `service.driverEvent` | S2.1-S2.11 incl. proof now mandatory for Failed | PASS (after fix #1) | none |
| 4 | Customer tracking without login | `/t/<token>` (random token) or tracking number + last 4 phone digits | `/api/track/:token`, `/api/lookup`, `public/parcel.js` | S1.3-S1.6: works anonymously; address, phone, email, driver and proof not exposed; unknown token 404; wrong digits refused | PASS | none |
| 5 | Simulated SMS and email | One SMS + one email row per event and recipient, shown in Notification History with status | `lib/notify.js`, `notifications` table | S1.1, S1.2: notifications created at Out for Delivery, Delivered, Failed, Retry; browser run lists them | PASS (simulated by design) | none |
| 6 | Daily performance report | Date picker; totals, success/completion/on-time rate, failure reasons, per driver, by hour; CSV download | `service.report`, `service.reportCsv` | P1 totals equal SQL counts; P2 fields; P3/P4 empty and invalid dates safe | PASS | none |
| S1 | Scenario 1: delivery and live tracking | Picked Up -> Out for Delivery -> Delivered, customer page polls 8-12 s, dispatcher by SSE plus 10 s poll | `server.js` SSE, `parcel.js` | S1.1-S1.9, Y1 (9 ms), browser run: customer page updated in ~6 s | PASS | none |
| S2 | Scenario 2: failed delivery and proof | Reason, note, photo (JPEG/PNG, magic bytes, <=450 KB), dispatcher sees proof, customer sees reason, retry/reassign keeps history | `service.driverEvent`, `proofs` table | S2.1-S2.11 incl. bad photos rejected, parcel unchanged after rejections, retry attempt 2 | PASS | none |
| S3 | Scenario 3: manifest and status progression | Import -> assign -> driver steps; invalid jumps 409; stale events recorded as ignored | `lib/status.js`, `service.js` | S1.7, S1.8, S3.1-S3.3 | PASS | none |
| K1 | No lost status updates | Row lock per parcel, one transaction per event, append-only history, unique event id, client queue with retry | `lockParcel`, `parcel_events.event_id UNIQUE` | C1 15 identical simultaneous events: 1 applied, 1 row; C2 competing events keep every row; offline queue run | PASS | none |
| K2 | No duplicate notifications | `UNIQUE(event_id, recipient, channel)` plus `ON CONFLICT DO NOTHING` | `migrations/001_init.sql`, `lib/notify.js` | S1.2, C3 no duplicate groups | PASS | none |
| K3 | Dispatcher at most 30 s behind | SSE push, 10 s poll fallback, "Stale" badge after 30 s | `server.js`, `admin.js` | Y1 9 ms by SSE; Y2 poll shows change; browser run 0.6 s | PASS locally | repeat on live site |
| K4 | Customer page supports concurrent users | 5 s server cache with ETag/304, short DB queries, pooled connections | `server.js` | Y3 300 simultaneous requests all 200 in 179 ms; Y4 100 unknown tokens no pool failure | PASS locally | NOT TESTED on Render free tier (cold start 30-60 s after idle) |
| A1 | Dispatcher and driver authentication | Signed 12 h tokens, scrypt-hashed PINs, rate limits | `lib/auth.js` | X1-X4, X9, S1.9 | PASS | none |

## A. Critical bugs
None open. Fixed: #1 (proof could be skipped on a failed delivery).

## B. Missing functionality
None of the six mandatory features. Not built: real SMS/email providers (requirement says simulated), customer-side proof view (deliberately private).

## C. Backend improvements (recommended, not blocking)
- Replace the admin token in the SSE query string with a one-time 60-second stream ticket (the token can appear in server logs).
- Single shared admin password: add per-dispatcher accounts if the course asks for roles.
- Paginate the board for dates with thousands of parcels (today it returns all rows for one date).

## D. Frontend improvements
- Dispatcher map or route view is not included (list and progress views only).
- Customer page ghost truck icon above the headline is faint on small screens (cosmetic).

## E. Database improvements
- Proof photos are stored in PostgreSQL `bytea`. For larger scale move them to object storage and keep only the key.
- Add a retention job for `notifications` and old `parcel_events` if the data grows.

## F. Performance and security
- Strict CSP, no inline scripts, nosniff, frame deny, no-referrer, HSTS behind HTTPS (X8, X5, X6).
- Parameterised SQL only (X7). Brute-force login blocked after 10 tries per 10 min (X9). Query-string tokens work only on the SSE route (X10).
- Single instance: SSE fan-out is in memory. Several instances would need a shared bus (Postgres LISTEN/NOTIFY or Redis).
- Free Render tier sleeps when idle and the free database expires 2027-01-11.

## G. Final testing plan
1. `npm test` (7) and `npm run audit` (61) on a throwaway database.
2. Browser run (31 checks) in `docs/TEST_RESULTS.md`.
3. Live site: run `docs/TEST_CHECKLIST.md` end to end on a phone and a laptop; open a customer link in 5 tabs while a driver updates; unplug the phone network during a driver update.
4. Open the live site once before the presentation to wake the free service.
