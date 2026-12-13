# SwiftRoute Logistic - regional courier parcel tracking (Cloud Computing final project, Theme C)

Node.js 20+ / Express / PostgreSQL. Student project (see `/about` in the app).

## Pages
| Page | URL |
|---|---|
| Home + tracking lookup | `/` |
| Customer tracking (token link, no login) | `/t/<token>` |
| Dispatcher: dashboard, parcels, drivers, manifest import, notifications, daily reports | `/dispatcher` |
| Driver app (PWA, offline queue) | `/driver` |
| About / disclosure | `/about` |

## Features
- Status flow: Manifest Imported -> Assigned to Driver -> Picked Up -> Out for Delivery -> Delivered | Failed Delivery (retry/reassign, attempt counter, full history).
- Transactions with row locks; duplicate and competing updates are safe; invalid jumps return 409.
- Notifications (simulated SMS/email) unique per event + recipient + channel.
- Failed delivery: reason list, note, proof photo (JPEG/PNG, magic-byte checked, <= 450 KB).
- CSV/XLSX manifest import with per-row validation, duplicate detection and clear messages.
- Weak network: driver queue in localStorage, same event id on retry, "Saved" shown only after server confirmation.
- Dispatcher live updates by Server-Sent Events + 10 s polling (stale badge after 30 s). Customer page polls every 8-12 s.
- Admin login (env password), driver PIN login (scrypt), rate limits, strict CSP, secure random tracking tokens, public view hides address/phone/driver.
- Sample data labelled SAMPLE, can be loaded/removed; Real/Sample scope filter.
- Daily report for any date + CSV download.

## Run
```
npm install
DATABASE_URL=postgres://user:pass@localhost:5432/swiftroute SESSION_SECRET=x DISPATCHER_PASSWORD=choose-one npm start
```
Migrations run on boot (`npm run migrate` to run alone). Demo driver PINs (sample drivers): Minjun Kim 1111, Seoyeon Park 2222, Jiho Lee 3333, Hana Choi 4444. Change/disable with `DEMO_SEED=off` in real use.
Tests: `TEST_DATABASE_URL=postgres://... npm test` (this DB's schema is wiped). Load test: `node scripts/loadtest.js`.

## Docs
`docs/DEPLOY_RENDER.md`, `docs/TEST_CHECKLIST.md`, `docs/TEST_RESULTS.md`, `docs/screenshots/`.

## Environment variables
`DATABASE_URL` (required), `SESSION_SECRET`, `DISPATCHER_PASSWORD` (or `ADMIN_PASSWORD`), `ADMIN_USER` (default admin), `TZ_NAME` (default Asia/Seoul), `PUBLIC_URL`, `DEMO_SEED`, `PGSSL`, `PORT`.

## Known limitations
- SMS and email are simulated (logged and shown in history), no real provider.
- Proof photos live in PostgreSQL (bytea), fine for a course project, not for large scale.
- Live push uses SSE on a single instance; several instances would need a shared bus.
- Render free tier: web service sleeps when idle; free PostgreSQL expires after 30 days (current one: 2027-01-11).
- Chrome may flag free `onrender.com` sub-domains; see DEPLOY_RENDER.md section 5.
