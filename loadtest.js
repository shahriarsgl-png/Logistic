// Simulates many customers opening tracking links at once.
// Usage: node scripts/loadtest.js <baseUrl> <trackingToken> [concurrency=200] [requests=5000]
const [base = 'http://localhost:3000', token, c = '200', n = '5000'] = process.argv.slice(2);
if (!token) { console.log('Usage: node scripts/loadtest.js <baseUrl> <trackingToken> [concurrency] [requests]'); process.exit(1); }
const conc = +c, total = +n, lat = []; let next = 0, errors = 0;
async function worker() {
  while (next++ < total) {
    const t = performance.now();
    try { const r = await fetch(`${base}/api/track/${token}`); await r.text(); if (!r.ok) errors++; } catch { errors++; }
    lat.push(performance.now() - t);
  }
}
(async () => {
  const t0 = performance.now(); await Promise.all(Array.from({ length: conc }, worker));
  const s = (performance.now() - t0) / 1000; lat.sort((a, b) => a - b); const p = q => lat[Math.min(lat.length - 1, Math.floor(lat.length * q))].toFixed(0);
  console.log(`${total} requests, ${conc} concurrent, ${s.toFixed(1)}s, ${(total / s).toFixed(0)} req/s, errors ${errors}`);
  console.log(`latency ms  p50 ${p(0.5)}  p95 ${p(0.95)}  p99 ${p(0.99)}  max ${lat[lat.length - 1].toFixed(0)}`);
})();
