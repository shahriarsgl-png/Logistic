# Deploy on Render

## 1. Database
Render dashboard -> your PostgreSQL (`swiftroute-db`) -> **Connections** -> copy the **Internal Database URL**.

## 2. Web service environment (service `swiftroute-logistics` -> Environment)
| Key | Value |
|---|---|
| `DATABASE_URL` | the Internal Database URL from step 1 |
| `SESSION_SECRET` | any long random string (keeps logins valid across restarts) |
| `DISPATCHER_PASSWORD` | the dispatcher/admin password (user name `admin`, change with `ADMIN_USER`) |
| `TZ_NAME` | `Asia/Seoul` |
| `NODE_ENV` | `production` |
| `DEMO_SEED` | `off` to skip sample data (optional) |

Build command `npm install`, start command `npm start`. Health check `/health`.
Alternatively use the `render.yaml` Blueprint in this repository.

## 3. Schema and migrations
Nothing to run by hand: `npm start` applies `migrations/*.sql` on boot (advisory-locked, tracked in `schema_migrations`). Manual run: `DATABASE_URL=... npm run migrate`.

## 4. Update the code
Upload/push the contents of this folder to the GitHub repo `main` branch. Render auto-deploys.

## 5. Chrome "Dangerous site" warning
This is a Google Safe Browsing false positive that sometimes hits free `onrender.com` sub-domains. Only Google can clear it:
1. Open https://safebrowsing.google.com/safebrowsing/report_error/?url=https://swiftroute-logistics.onrender.com and submit "report incorrect phishing warning".
2. Add the site to Google Search Console (HTML-tag or DNS verification) -> Security issues -> **Request review**.
3. A custom domain, or a new service name, also avoids a flagged sub-domain.
The app now has a clear student-project disclosure page (`/about`), no inline scripts, a strict CSP and no look-alike login pages.

## Local run
`scripts/dev-env.sh` or: `DATABASE_URL=postgres://user:pass@localhost:5432/swiftroute DISPATCHER_PASSWORD=choose-one npm start`
