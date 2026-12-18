'use strict';
const crypto = require('crypto');
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
if (!process.env.SESSION_SECRET) console.warn('SESSION_SECRET not set: logins will reset on every restart');
const TTL_MS = 12 * 3600 * 1000;
const b64 = b => Buffer.from(b).toString('base64url');

function sign(payload, ttl) {
  const body = b64(JSON.stringify({ ...payload, exp: Date.now() + (ttl || TTL_MS) }));
  return body + '.' + crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
}
function verify(token) {
  if (typeof token !== 'string' || token.length > 600) return null;
  const [body, sig] = token.split('.'); if (!body || !sig) return null;
  const want = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  const a = Buffer.from(sig), b = Buffer.from(want);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try { const p = JSON.parse(Buffer.from(body, 'base64url').toString()); return p.exp > Date.now() ? p : null; } catch { return null; }
}
const safeEq = (x, y) => { const a = Buffer.from(String(x)), b = Buffer.from(String(y)); return a.length === b.length && crypto.timingSafeEqual(a, b); };
function hashPin(pin) { const salt = crypto.randomBytes(12).toString('hex'); return salt + ':' + crypto.scryptSync(String(pin), salt, 32).toString('hex'); }
function checkPin(pin, stored) {
  const [salt, hash] = String(stored || '').split(':'); if (!salt || !hash) return false;
  return safeEq(crypto.scryptSync(String(pin), salt, 32).toString('hex'), hash);
}
// Small in-memory sliding-window limiter (single instance is enough for this project).
function limiter(max, windowMs) {
  const hits = new Map();
  return key => {
    const now = Date.now(), list = (hits.get(key) || []).filter(t => now - t < windowMs);
    if (list.length >= max) { hits.set(key, list); return false; }
    list.push(now); hits.set(key, list); if (hits.size > 5000) hits.clear(); return true;
  };
}
function bearer(req) { return (req.headers.authorization || '').replace(/^Bearer /, ''); }
const need = role => (req, res, next) => {
  const t = bearer(req) || (req.allowQueryToken ? req.query.token : '');
  const s = verify(t);
  if (!s || (role && s.r !== role)) return res.status(401).json({ error: 'Please sign in again' });
  req.user = s; next();
};
const bearerOf = bearer;
module.exports = { bearerOf, sign, verify, safeEq, hashPin, checkPin, limiter, need };
