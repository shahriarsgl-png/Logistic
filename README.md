# SwiftRoute: courier tracking web app (Theme C, Logistics)

Cloud Computing final project, Kyungsung University. A regional courier for online shops needs to stop answering
"where is my parcel?" calls, replace paper proof of delivery, and keep dispatchers, drivers and customers on the same live data.

**Stack:** Node.js 20+, Express, plain HTML/CSS/JS (no build step), one runtime dependency. Deploys to Render as a web service.

## What the client asked for, and where it lives

| Client requirement | Where |
|---|---|
| Daily manifest import from partner shops | Dispatcher, *Import manifest* tab. `POST /api/manifest` (CSV or JSON). Same shop + order ref + date is never imported twice |
| Dispatcher board: all drivers, stops, status, delays | `/dispatcher`, *Live board*. Pushed with Server-Sent Events, plus a 10 s poll as fallback. Delayed stops (past their due time and still open) are highlighted and filterable |
| Driver view: today's stops, delivered or failed, proof | `/driver`. Works offline: updates wait in a queue on the phone and are sent when signal returns. Proof is a note and/or a photo shrunk to about 800 px before upload |
| Customer tracking page by link, no login | `/t/<token>`. Token is random and unguessable. Shows first name, status, expected time, how many stops are before theirs, and the update timeline (no address or phone). Customers without the link can find their parcel on the home page with order number + last 4 phone digits |
| Customer notifications (simulated SMS + email) | Written to a notification log (dispatcher, *Notifications* tab) when a stop is scheduled, out for delivery, delivered or failed |
| Daily performance report | Dispatcher, *Daily report*: delivery rate, on-time rate, per driver table, failure reasons, CSV download |

## Success measures and how they are met

* **No lost status updates.** The driver app stores every update in a local queue and retries until the server acknowledges it. The server writes each change to disk (atomic write) before it answers.
* **No duplicate customer messages.** Every driver update carries a unique `eventId`, reused on every retry; the server ignores a repeated id. Messages are additionally keyed by stop + status, so a stop can only trigger one SMS and one email per status.
* **Late or out-of-order updates are safe.** An update older than the stop's current state, or one that would move a closed stop back to "out for delivery", is recorded in the history but not applied.
* **Dispatcher board at most 30 s behind.** SSE pushes within a second; the page also re-fetches every 10 s and shows a red *STALE* badge if it has not had fresh data for 30 s.
* **Tracking page holds up under load.** Public endpoint serves a small cached response (10 s cache, invalidated on every change) with ETag support, so repeat checks get `304 Not Modified`. Pages poll every 15 to 25 s with random jitter and pause when the tab is hidden. Local test: 6,000 requests at 300 concurrent users, 0 errors, p95 about 0.4 s on one shared CPU. Run `npm run loadtest -- <url> <token>`.

`npm test` (server must be running) checks the API rules above automatically. The browser flows (dispatcher drawer, driver offline queue, customer lookup) were also tested end to end in Chromium.

## Run locally

```bash
npm install
npm start                      # http://localhost:3000
npm test                       # in a second terminal
```

Demo logins: dispatcher password `dispatch123` (override with `DISPATCHER_PASSWORD`); drivers Minjun Kim `1111`, Seoyeon Park `2222`, Jiho Lee `3333`, Hana Choi `4444`.
The app starts with 24 demo stops for today. *Import manifest → Reset demo data* restores them.

## Deploy on Render

The repo contains `render.yaml`. Settings: runtime Node, build `npm install`, start `npm start`, health check `/health`, auto-deploy on every push to `main`.
Set `DISPATCHER_PASSWORD` in the Render dashboard.

| Variable | Purpose | Default |
|---|---|---|
| `DISPATCHER_PASSWORD` | Dispatcher login | `dispatch123` |
| `TZ_NAME` | Timezone used for "today" and due times | `Asia/Seoul` |
| `DATA_DIR` | Where `db.json` and photos are stored | `./data` |
| `PUBLIC_URL` | Base URL used in notification links | taken from the request |
| `DEMO_SEED` | `off` disables loading a demo day (with due times relative to the current time) after a restart | on |

## Suggested demo flow (10 minutes)

1. Dispatcher: import `public/sample/manifest.csv`, import it again (nothing duplicates), open the *Notifications* tab.
2. Phone: driver login, *Start route*, mark one stop delivered with a photo.
3. Turn on airplane mode, mark another stop failed, show the "Waiting to sync" badge, turn signal back on.
4. Dispatcher board updates by itself; open the stop to see history and the proof photo.
5. Open the customer tracking link in a private window; show the report tab and the reliability panel.

## Architecture and cost notes

```
 Driver phone (PWA, offline queue) ──┐
 Dispatcher browser (SSE + poll) ────┼──▶  Render web service (Node/Express) ──▶ db.json + photos on disk
 Customers (cached tracking page) ───┘
```

* One small always-on web service is enough for a regional courier: about 1,500 tracking requests per second on a single shared CPU in the local test, and each request is roughly 1 KB.
* Free plan caveats: the service sleeps after inactivity (first request is slow) and its disk is ephemeral, so data resets on redeploy. For real use, attach a Render Disk and set `DATA_DIR`, or replace `lib/store.js` with Postgres.
* Environmental angle: caching and 304 responses cut repeat work on the server; photos are shrunk on the phone before upload, which saves mobile data and storage; no polling when a page is hidden.

## Known limits

Single instance (state is in memory plus disk, so it does not scale horizontally without moving to Postgres and a shared push channel). SMS and email are simulated. Driver PINs and the dispatcher password are simple shared secrets, suitable for a course project.
