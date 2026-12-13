// Usage: DATABASE_URL=postgres://... node scripts/migrate.js
const db = require('../lib/db');
db.migrate().then(a => { console.log(a.length ? 'Applied: ' + a.join(', ') : 'Database is up to date'); return db.close(); }).catch(e => { console.error(e.message); process.exit(1); });
