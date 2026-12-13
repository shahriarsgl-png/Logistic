'use strict';
const { Pool, types } = require('pg');
const fs = require('fs'), path = require('path');
types.setTypeParser(1082, v => v);                 // DATE -> 'YYYY-MM-DD'
types.setTypeParser(20, v => parseInt(v, 10));     // BIGINT / COUNT -> number
types.setTypeParser(1700, v => parseFloat(v));     // NUMERIC -> number

let pool = null;
function sslFor(url) {
  if (process.env.PGSSL === 'disable') return false;
  if (process.env.PGSSL === 'require') return { rejectUnauthorized: false };
  try { const h = new URL(url).hostname; return h.includes('.') && h !== 'localhost' && h !== '127.0.0.1' ? { rejectUnauthorized: false } : false; } catch { return false; }
}
function getPool() {
  if (!pool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is not set. See docs/DEPLOY_RENDER.md');
    pool = new Pool({ connectionString: url, ssl: sslFor(url), max: 10, idleTimeoutMillis: 30000, connectionTimeoutMillis: 10000 });
    pool.on('error', e => console.error('pg pool error', e.message));
  }
  return pool;
}
const query = (text, params) => getPool().query(text, params);

// Run fn inside a transaction. Serialization failures and deadlocks are retried a few times.
async function tx(fn) {
  for (let attempt = 1; ; attempt++) {
    const c = await getPool().connect();
    try {
      await c.query('BEGIN');
      const out = await fn(c);
      await c.query('COMMIT');
      return out;
    } catch (e) {
      try { await c.query('ROLLBACK'); } catch { /* connection already gone */ }
      if ((e.code === '40001' || e.code === '40P01') && attempt < 4) continue;
      throw e;
    } finally { c.release(); }
  }
}

async function migrate() {
  const dir = path.join(__dirname, '..', 'migrations');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort();
  const c = await getPool().connect();
  try {
    await c.query('SELECT pg_advisory_lock(727001)');
    await c.query('CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const done = new Set((await c.query('SELECT version FROM schema_migrations')).rows.map(r => r.version));
    const applied = [];
    for (const f of files) {
      if (done.has(f)) continue;
      await c.query('BEGIN');
      try { await c.query(fs.readFileSync(path.join(dir, f), 'utf8')); await c.query('INSERT INTO schema_migrations(version) VALUES ($1)', [f]); await c.query('COMMIT'); applied.push(f); }
      catch (e) { await c.query('ROLLBACK'); throw new Error(`Migration ${f} failed: ${e.message}`); }
    }
    return applied;
  } finally { try { await c.query('SELECT pg_advisory_unlock(727001)'); } catch { /* ignore */ } c.release(); }
}
async function close() { if (pool) { await pool.end(); pool = null; } }
module.exports = { query, tx, migrate, close, getPool };
