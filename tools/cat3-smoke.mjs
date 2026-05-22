/**
 * Cat 3 smoke test — validates auth flow and that autocannon exposes P95.
 * Runs 20 requests at c2 against my-week and inspects the result shape.
 */
import autocannon from 'autocannon';

const BASE = 'http://localhost:3000';

async function getSessionCookie() {
  const csrfRes = await fetch(`${BASE}/api/csrf-token`);
  const csrfBody = await csrfRes.json();
  const csrfToken = csrfBody.token ?? csrfBody.csrfToken;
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
  for (const c of allCookies) {
    const name = c.split('=')[0];
    map.set(name, c);
  }
  return Array.from(map.values()).join('; ');
}

function runAutocannon(opts) {
  return new Promise((resolve, reject) => {
    autocannon(opts, (err, result) => err ? reject(err) : resolve(result));
  });
}

const cookie = await getSessionCookie();
console.log('Cookie obtained:', cookie.split(';').length, 'cookie(s)');

const singleRes = await fetch(`${BASE}/api/dashboard/my-week`, { headers: { Cookie: cookie } });
console.log('Single request status:', singleRes.status);

const result = await runAutocannon({
  url: BASE + '/api/dashboard/my-week',
  connections: 2,
  amount: 20,
  pipelining: 1,
  timeout: 60,
  headers: { Cookie: cookie },
  percentiles: [50, 90, 95, 99],
});

console.log('\n--- autocannon result.latency keys ---');
console.log(Object.keys(result.latency).sort());
console.log('\n--- result.latency ---');
console.log(result.latency);
console.log('\n--- status counts ---');
console.log({ non2xx: result.non2xx, errors: result.errors, timeouts: result.timeouts, total: result.requests?.total });
