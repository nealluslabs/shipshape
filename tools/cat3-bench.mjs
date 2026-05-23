/**
 * Cat 3 benchmark — runs autocannon and computes P50/P95/P99 manually
 * from per-response latencies. Targets /api/dashboard/my-week and /api/team/grid.
 *
 * Usage:
 *   node tools/cat3-bench.mjs <label> [concurrency]
 *
 * Examples:
 *   node tools/cat3-bench.mjs before-c10 10
 *   node tools/cat3-bench.mjs after-c25  25
 *
 * Requires API on http://localhost:3000.
 * Writes results to tools/cat3-results/<label>.json
 */
import autocannon from 'autocannon';
import { mkdir, writeFile } from 'fs/promises';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const RESULTS_DIR = join(__dirname, 'cat3-results');
const BASE = 'http://localhost:3000';

const ENDPOINTS = [
  { name: 'dashboard-my-week', path: '/api/dashboard/my-week' },
  { name: 'team-grid',         path: '/api/team/grid?sprint_count=8' },
];

async function getSessionCookie() {
  const csrfRes = await fetch(`${BASE}/api/csrf-token`);
  if (!csrfRes.ok) throw new Error(`CSRF fetch failed: ${csrfRes.status}`);
  const csrfBody = await csrfRes.json();
  const csrfToken = csrfBody.token ?? csrfBody.csrfToken;
  if (!csrfToken) throw new Error(`No CSRF token: ${JSON.stringify(csrfBody)}`);

  const csrfCookies = csrfRes.headers.getSetCookie?.() ?? [];
  const csrfCookieHeader = csrfCookies.map(c => c.split(';')[0]).join('; ');

  const loginRes = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-csrf-token': csrfToken,
      Cookie: csrfCookieHeader,
    },
    body: JSON.stringify({ email: 'alice.chen@ship.local', password: 'admin123' }),
  });
  if (!loginRes.ok) {
    const text = await loginRes.text();
    throw new Error(`Login failed: ${loginRes.status} ${text}`);
  }

  const loginCookies = loginRes.headers.getSetCookie?.() ?? [];
  const allCookies = [...csrfCookies, ...loginCookies].map(c => c.split(';')[0]).filter(Boolean);
  const map = new Map();
  for (const c of allCookies) map.set(c.split('=')[0], c);
  return Array.from(map.values()).join('; ');
}

function pct(sortedAsc, p) {
  if (sortedAsc.length === 0) return null;
  const idx = Math.min(sortedAsc.length - 1, Math.ceil((p / 100) * sortedAsc.length) - 1);
  return sortedAsc[Math.max(0, idx)];
}

function runAutocannon(opts) {
  return new Promise((resolve, reject) => {
    const latencies = [];
    const statusCounts = {};
    const inst = autocannon(opts, (err, result) => {
      if (err) return reject(err);
      resolve({ result, latencies, statusCounts });
    });
    inst.on('response', (_client, statusCode, _resBytes, responseTime) => {
      latencies.push(responseTime);
      statusCounts[statusCode] = (statusCounts[statusCode] ?? 0) + 1;
    });
  });
}

async function main() {
  const label = process.argv[2];
  const concurrency = parseInt(process.argv[3] ?? '10', 10);
  const amount = parseInt(process.argv[4] ?? '500', 10);
  if (!label) {
    console.error('Usage: node tools/cat3-bench.mjs <label> [concurrency] [amount]');
    process.exit(1);
  }

  console.log(`\nAuthenticating...`);
  const cookie = await getSessionCookie();
  console.log(`Got session cookie: ${cookie.split(';').length} cookie(s)`);

  await mkdir(RESULTS_DIR, { recursive: true });
  const allResults = {};

  for (const ep of ENDPOINTS) {
    console.log(`\n=== ${ep.name} @ c${concurrency}, n=${amount} ===`);
    const { result, latencies, statusCounts } = await runAutocannon({
      url: BASE + ep.path,
      connections: concurrency,
      amount,
      pipelining: 1,
      timeout: 60,
      headers: { Cookie: cookie },
    });

    const sorted = [...latencies].sort((a, b) => a - b);
    const p50 = pct(sorted, 50);
    const p90 = pct(sorted, 90);
    const p95 = pct(sorted, 95);
    const p99 = pct(sorted, 99);

    const non2xx = result.non2xx ?? 0;
    const errors = result.errors ?? 0;
    const timeouts = result.timeouts ?? 0;
    const total = result.requests?.total ?? latencies.length;

    console.log(`  Requests: ${total} | captured latencies: ${latencies.length}`);
    console.log(`  Status:   ${JSON.stringify(statusCounts)}`);
    console.log(`  Errors:   non2xx=${non2xx} errors=${errors} timeouts=${timeouts}`);
    console.log(`  Latency:  P50=${p50}ms  P90=${p90}ms  P95=${p95}ms  P99=${p99}ms`);
    console.log(`            Avg=${result.latency.average}ms  Max=${result.latency.max}ms  StdDev=${result.latency.stddev}ms`);
    console.log(`  Throughput: ${result.requests.average} req/s`);

    allResults[ep.name] = {
      concurrency,
      amount,
      total,
      capturedLatencies: latencies.length,
      statusCounts,
      non2xx,
      errors,
      timeouts,
      latency: {
        p50, p90, p95, p99,
        avg: result.latency.average,
        max: result.latency.max,
        stddev: result.latency.stddev,
        autocannon_p97_5: result.latency.p97_5,
      },
      throughput: result.requests.average,
    };

    // Cooldown to avoid rate limiter + give server time to settle
    await new Promise(r => setTimeout(r, 3000));
  }

  const out = join(RESULTS_DIR, `${label}.json`);
  await writeFile(out, JSON.stringify({ label, concurrency, timestamp: new Date().toISOString(), results: allResults }, null, 2));
  console.log(`\nWrote: ${out}`);
}

main().catch(err => { console.error('Bench failed:', err); process.exit(1); });
