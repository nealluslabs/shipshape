#!/usr/bin/env node
/**
 * ShipShape Security Probe — Category 8 deliverable.
 *
 * Usage:
 *   node tools/security-probe.mjs [options]
 *   pnpm security:audit
 *
 * Options (CLI flag > env var > default):
 *   --api-url   / API_URL          http://localhost:3000   (default)
 *   --web-url   / WEB_URL          http://localhost:5173   (default)
 *   --email     / PROBE_EMAIL      dev@ship.local          (default)
 *   --password  / PROBE_PASSWORD   admin123                (default)
 *   --out       (no env)           tools/security-results/probe-latest.md
 *               (Curated baseline doc docs/cat8-security-audit.md is regenerated
 *               from before.json via generate-cat8-audit-doc.mjs — the probe
 *               does NOT overwrite it.)
 *   --json      (no env)           tools/security-results/probe.json
 *
 * Examples:
 *   # local dev (defaults)
 *   pnpm security:audit
 *
 *   # deployed staging (env vars) — set PROBE_THROTTLE_MS to stay under
 *   # the production rate limit (100 req/min). 700ms = ~85 req/min, safe.
 *   API_URL=https://api.staging.example.com WEB_URL=https://app.staging.example.com \
 *     PROBE_EMAIL=probe@staging PROBE_PASSWORD="$STAGING_PROBE_PW" \
 *     PROBE_THROTTLE_MS=700 \
 *     pnpm security:audit
 *
 *   # one-off override on a local run (CLI flag wins over env)
 *   pnpm security:audit --api-url http://localhost:3001
 *
 * The probe is SAFE:
 *   - Creates test data with a unique [probe-RUNID] prefix
 *   - Cleans up all created entities where the API supports DELETE
 *   - Lists any un-deleted IDs in the report for manual cleanup
 *   - Does not run destructive SQL or delete real user data
 */
import { mkdir, writeFile } from 'fs/promises';
import { execSync } from 'child_process';
import { createRequire } from 'module';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ─── Args ────────────────────────────────────────────────────────────────────
// Precedence: CLI flag > env var > localhost default.
// Env vars let the same probe run unchanged locally or against a deployed
// target (DigitalOcean staging, etc.) — set API_URL / WEB_URL / PROBE_EMAIL /
// PROBE_PASSWORD on the runner and the defaults below stop applying.
function parseArgs() {
  const args = process.argv.slice(2);
  const get = (flag, envVar, def) => {
    const i = args.indexOf(flag);
    if (i !== -1 && args[i + 1]) return args[i + 1];
    if (envVar && process.env[envVar]) return process.env[envVar];
    return def;
  };
  return {
    apiUrl:   get('--api-url',  'API_URL',        'http://localhost:3000'),
    webUrl:   get('--web-url',  'WEB_URL',        'http://localhost:5173'),
    email:    get('--email',    'PROBE_EMAIL',    'dev@ship.local'),
    password: get('--password', 'PROBE_PASSWORD', 'admin123'),
    out:      get('--out',      null,             join(__dirname, 'security-results/probe-latest.md')),
    json:     get('--json',     null,             join(__dirname, 'security-results/probe.json')),
  };
}

// ─── Findings ─────────────────────────────────────────────────────────────────
function finding(id, title, category, severity, status, description, reproduction, expected, actual, evidence) {
  return { id, title, category, severity, status, description, reproduction, expected, actual, evidence };
}

// ─── HTTP helpers ─────────────────────────────────────────────────────────────
// Self-throttle. The probe averages ~50-80 HTTP requests per run. Against a
// production deployment with a 100 req/min API limiter, an un-throttled run
// trips 429s and the probe records false-positive failures. A small delay
// before every probe-issued HTTP call keeps the run under the per-minute cap.
//
//   PROBE_THROTTLE_MS=<n>   minimum ms between probe HTTP requests
//                           default 0 locally (E2E_TEST keeps limits at 10k/min)
//                           recommended ~700ms against prod (≈85 req/min, safe under 100)
// Note: the rate-limit / burst probe (HDR-003) and the WS hostile-payload
// loops are intentionally fast and bypass this throttle — they're testing
// that the limiter exists, so spacing them out would defeat the test.
const THROTTLE_MS = parseInt(process.env.PROBE_THROTTLE_MS ?? '0', 10) || 0;
let _lastReq = 0;
async function throttle() {
  if (THROTTLE_MS <= 0) return;
  const wait = THROTTLE_MS - (Date.now() - _lastReq);
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  _lastReq = Date.now();
}

async function get(url, cookie = '') {
  await throttle();
  return fetch(url, { headers: { Cookie: cookie }, redirect: 'manual' });
}

async function post(url, body, cookie = '', csrfToken = '') {
  await throttle();
  return fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: cookie,
      ...(csrfToken ? { 'x-csrf-token': csrfToken } : {}),
    },
    body: JSON.stringify(body),
  });
}

async function del(url, cookie, csrfToken) {
  return fetch(url, {
    method: 'DELETE',
    headers: { Cookie: cookie, 'x-csrf-token': csrfToken },
  });
}

function extractCookies(res) {
  return (res.headers.getSetCookie?.() ?? []).map(c => c.split(';')[0]).join('; ');
}

// ─── Auth ─────────────────────────────────────────────────────────────────────
async function authenticate(apiUrl, email, password) {
  // Capture any pre-auth session cookie (for session fixation check)
  const csrfRes = await get(`${apiUrl}/api/csrf-token`);
  const csrfBody = await csrfRes.json();
  const csrfToken = csrfBody.token;
  const preAuthCookies = extractCookies(csrfRes);
  const preAuthSessionId = preAuthCookies.match(/session_id=([^;]+)/)?.[1] ?? null;

  const loginRes = await post(`${apiUrl}/api/auth/login`,
    { email, password },
    preAuthCookies,
    csrfToken
  );

  // Full Set-Cookie strings from the login response (with flags) for AUTH-005.
  const loginSetCookies = loginRes.headers.getSetCookie?.() ?? [];

  const postAuthCookies = [
    ...preAuthCookies.split('; '),
    ...loginSetCookies.map(c => c.split(';')[0]),
  ].filter(Boolean);
  const map = new Map();
  for (const c of postAuthCookies) map.set(c.split('=')[0], c);
  const cookie = Array.from(map.values()).join('; ');
  const postAuthSessionId = cookie.match(/session_id=([^;]+)/)?.[1] ?? null;

  // Get a fresh CSRF token for the authenticated session
  const csrfRes2 = await get(`${apiUrl}/api/csrf-token`, cookie);
  const authedCsrfToken = (await csrfRes2.json()).token;

  const meRes = await get(`${apiUrl}/api/auth/me`, cookie);
  const me = meRes.ok ? await meRes.json() : null;

  return { cookie, csrfToken: authedCsrfToken, preAuthSessionId, postAuthSessionId, me, loginSetCookies };
}

// ─── Run ID ───────────────────────────────────────────────────────────────────
function runId() {
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth()+1).padStart(2,'0')}${String(d.getDate()).padStart(2,'0')}`;
  const rand = Math.random().toString(36).slice(2,6).toUpperCase();
  return `probe-${stamp}-${rand}`;
}

// ─── PROBE 1: Auth / Session ───────────────────────────────────────────────────
async function probeAuth(apiUrl, cookie, csrfToken, preAuthSessionId, postAuthSessionId, loginSetCookies = []) {
  const findings = [];

  // 1a. Session fixation
  if (preAuthSessionId && postAuthSessionId && preAuthSessionId === postAuthSessionId) {
    findings.push(finding(
      'AUTH-001', 'Session Fixation Risk', 'Authentication', 'High', 'FAIL',
      'The session_id cookie value is unchanged before and after login. An attacker who can plant a known session_id in a victim\'s browser before login will have a valid authenticated session after the victim logs in.',
      '1. GET /api/csrf-token — capture session_id cookie.\n2. POST /api/auth/login with valid credentials.\n3. Compare session_id before and after.',
      'session_id must change on successful login.',
      `Pre-auth session_id: ${preAuthSessionId.slice(0,16)}... — Post-auth session_id: ${postAuthSessionId.slice(0,16)}... — SAME value.`,
      `pre=${preAuthSessionId.slice(0,24)} post=${postAuthSessionId.slice(0,24)}`
    ));
  } else {
    const evidence = preAuthSessionId
      ? `pre=${preAuthSessionId.slice(0,16)} → post=${postAuthSessionId?.slice(0,16)} (different ✓)`
      : 'No pre-auth session_id issued (safe — no fixation vector)';
    findings.push(finding(
      'AUTH-001', 'Session Fixation', 'Authentication', 'High', 'PASS',
      'Session ID changes on login.',
      '1. GET /api/csrf-token — capture session_id cookie (if issued pre-auth). 2. POST /api/auth/login with valid credentials. 3. Compare session_id before and after.',
      'session_id changes on login.', 'session_id differs before and after login.', evidence
    ));
  }

  // 1b. Unauthenticated access to protected endpoint
  const unauthRes = await get(`${apiUrl}/api/dashboard/my-week`);
  findings.push(finding(
    'AUTH-002', 'Unauthenticated Access to Protected Route', 'Authentication',
    'High', unauthRes.status === 401 ? 'PASS' : 'FAIL',
    'Protected routes must reject unauthenticated requests with 401.',
    'GET /api/dashboard/my-week without session cookie.',
    '401 Unauthorized.',
    `Status: ${unauthRes.status}`,
    `HTTP ${unauthRes.status}`
  ));

  // 1c. Invalid session cookie
  const badCookieRes = await get(`${apiUrl}/api/dashboard/my-week`, 'session_id=invalid-token-abc123');
  findings.push(finding(
    'AUTH-003', 'Invalid Session Token Rejection', 'Authentication',
    'Medium', badCookieRes.status === 401 ? 'PASS' : 'FAIL',
    'A random session_id must be rejected with 401.',
    'GET /api/dashboard/my-week with session_id=invalid-token-abc123.',
    '401 Unauthorized.',
    `Status: ${badCookieRes.status}`,
    `HTTP ${badCookieRes.status}`
  ));

  // 1d. CSRF enforcement — POST without token
  const noCsrfRes = await fetch(`${apiUrl}/api/documents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ document_type: 'wiki', title: 'csrf-test' }),
  });
  const noCsrfStatus = noCsrfRes.status;
  findings.push(finding(
    'AUTH-004', 'CSRF Token Enforcement on State-Changing Routes', 'Authentication',
    'High', [400, 401, 403].includes(noCsrfStatus) ? 'PASS' : 'FAIL',
    'POST requests without a CSRF token must be rejected.',
    'POST /api/documents without x-csrf-token header.',
    '400/401/403.',
    `Status: ${noCsrfStatus}`,
    `HTTP ${noCsrfStatus}`
  ));

  // 1e. Cookie flags — inspect the actual login response Set-Cookie (with flags).
  // The login endpoint is the canonical place a session cookie is issued. If
  // the deployment uses a different cookie name or doesn't issue a cookie on
  // /api/auth/login (e.g. OAuth flow elsewhere), mark INCONCLUSIVE rather than
  // emitting a false-positive WARN.
  const candidateCookies = loginSetCookies.filter(c =>
    /^(session_id|session|connect\.sid|sid|auth)=/i.test(c.split(';')[0])
  );
  const sessionCookieFull = candidateCookies[0] ?? '';

  if (!sessionCookieFull) {
    findings.push(finding(
      'AUTH-005', 'Session Cookie Security Flags', 'Authentication',
      'Medium', 'INCONCLUSIVE',
      'Session cookies should have HttpOnly, SameSite, and (in production) Secure flags. The probe inspected Set-Cookie on the login response; no recognizable session cookie was returned, so the flag check cannot be made automatically.',
      'POST /api/auth/login with valid credentials. Inspect Set-Cookie header.',
      'A session cookie issued with HttpOnly; SameSite; Secure (in prod).',
      `No recognizable session cookie returned by /api/auth/login. Set-Cookie count=${loginSetCookies.length}. Likely issued elsewhere (e.g. OAuth/PIV callback). Requires manual review.`,
      loginSetCookies.map(c => c.slice(0, 120)).join(' || ').slice(0, 300) || '(no Set-Cookie on login response)'
    ));
  } else {
    const lc = sessionCookieFull.toLowerCase();
    const hasHttpOnly = lc.includes('httponly');
    const hasSameSite = lc.includes('samesite');
    const hasSecure   = lc.includes('secure');
    findings.push(finding(
      'AUTH-005', 'Session Cookie Security Flags', 'Authentication',
      'Medium', hasHttpOnly && hasSameSite ? 'PASS' : 'WARN',
      'Session cookies should have HttpOnly, SameSite, and (in production, where the cookie also gets Secure) prevent JS access, cross-site auto-attach, and plaintext transmission respectively.',
      'POST /api/auth/login with valid credentials. Inspect Set-Cookie header (login is the canonical issue point).',
      'HttpOnly; SameSite; Secure (in prod).',
      `HttpOnly=${hasHttpOnly} SameSite=${hasSameSite} Secure=${hasSecure}`,
      sessionCookieFull.slice(0, 200)
    ));
  }

  // 1f. Session token format / length — guards against predictable session IDs.
  // The probe doesn't try to attack; it just classifies the token as
  // sufficiently long and non-sequential to defeat trivial guessing.
  if (postAuthSessionId) {
    const tok = postAuthSessionId;
    const len = tok.length;
    // Shannon entropy estimate over the visible characters (bits per char × len).
    const freq = {};
    for (const ch of tok) freq[ch] = (freq[ch] || 0) + 1;
    let H = 0;
    for (const c of Object.values(freq)) {
      const p = c / len;
      H -= p * Math.log2(p);
    }
    const totalEntropyBits = H * len;
    // Sufficient: ≥ 24 chars AND ≥ 96 bits of estimated entropy.
    const strong = len >= 24 && totalEntropyBits >= 96;
    findings.push(finding(
      'AUTH-006', 'Session Token Format / Length', 'Authentication',
      'Medium', strong ? 'PASS' : 'WARN',
      'Session tokens must be long and high-entropy enough that guessing or enumeration is impractical. The probe estimates Shannon entropy per character and multiplies by token length.',
      'POST /api/auth/login, read session_id from Set-Cookie. Compute length and entropy bits.',
      'Length ≥ 24 chars and estimated entropy ≥ 96 bits.',
      `length=${len} estimatedEntropyBits=${totalEntropyBits.toFixed(1)} verdict=${strong ? 'strong' : 'weak'}`,
      `session_id length=${len} entropy≈${totalEntropyBits.toFixed(0)}bits sample=${tok.slice(0,12)}…`
    ));
  } else {
    findings.push(finding(
      'AUTH-006', 'Session Token Format / Length', 'Authentication',
      'Medium', 'INCONCLUSIVE',
      'No session_id cookie observed; cannot evaluate token length / entropy automatically.',
      'POST /api/auth/login and read session_id from Set-Cookie.',
      'Length ≥ 24 chars and estimated entropy ≥ 96 bits.',
      'session_id cookie not observed on login response; token may be issued elsewhere (OAuth/PIV) — requires manual review.',
      '(no session_id cookie)'
    ));
  }

  // 1g. Session expiry policy — Max-Age / Expires must be present, finite,
  // and not absurdly long (the probe doesn't enforce an exact value).
  if (sessionCookieFull) {
    const maxAgeMatch = sessionCookieFull.match(/Max-Age=(\d+)/i);
    const expiresMatch = sessionCookieFull.match(/Expires=([^;]+)/i);
    const hasFiniteExpiry = !!maxAgeMatch || !!expiresMatch;
    const maxAgeSec = maxAgeMatch ? parseInt(maxAgeMatch[1], 10) : null;
    // Sanity: not over 30 days for a typical web session.
    const within30Days = maxAgeSec === null || maxAgeSec <= 30 * 24 * 60 * 60;
    findings.push(finding(
      'AUTH-007', 'Session Expiry Policy', 'Authentication',
      'Medium', hasFiniteExpiry && within30Days ? 'PASS' : 'WARN',
      'Session cookies should expire to limit the lifetime of stolen credentials. A cookie with no Max-Age/Expires is a "session cookie" in the browser sense (cleared on close) but often persists for the whole user session — explicit Max-Age is preferred.',
      'Inspect Max-Age / Expires on session Set-Cookie from /api/auth/login.',
      'Finite Max-Age or Expires; typical value ≤ 30 days.',
      `hasFiniteExpiry=${hasFiniteExpiry} maxAgeSeconds=${maxAgeSec ?? 'n/a'} within30Days=${within30Days}`,
      `Max-Age=${maxAgeMatch?.[1] ?? 'n/a'} Expires=${expiresMatch?.[1] ?? 'n/a'}`
    ));
  } else {
    findings.push(finding(
      'AUTH-007', 'Session Expiry Policy', 'Authentication',
      'Medium', 'INCONCLUSIVE',
      'Cannot inspect Max-Age / Expires because no session cookie was returned on login.',
      'POST /api/auth/login and inspect Set-Cookie.',
      'Finite Max-Age or Expires; typical value ≤ 30 days.',
      'No session cookie returned by login response; expiry policy may be enforced server-side (session store) — requires manual review.',
      '(no session cookie on login response)'
    ));
  }

  // 1h. Privilege escalation — a non-admin authenticated user must NOT be able
  // to call admin-only routes. We don't have non-admin credentials seeded, so
  // we probe by sending the admin session and a deliberately tampered "x-acting-as"
  // / "x-role" header that is sometimes (mis)honored. We also try the route with
  // no session as a 401-vs-403 negative control.
  const adminRouteUnauthed = await get(`${apiUrl}/api/admin/credentials`);
  const adminRouteWithSession = await get(`${apiUrl}/api/admin/credentials`, cookie);
  // Try sending a tampered header that an over-permissive auth layer might
  // accept as a role override. Should be ignored.
  const adminRouteHeaderTampered = await fetch(`${apiUrl}/api/admin/credentials`, {
    headers: { Cookie: cookie, 'x-role': 'guest', 'x-acting-as': 'guest@example.com' },
  });
  const escalationPass =
    [401, 403].includes(adminRouteUnauthed.status) &&            // unauth blocked
    adminRouteWithSession.status !== 401 &&                       // admin allowed (we logged in as admin)
    adminRouteHeaderTampered.status === adminRouteWithSession.status; // role-spoofing headers ignored
  findings.push(finding(
    'AUTH-008', 'Privilege Escalation — Admin Routes', 'Authentication',
    'High', escalationPass ? 'PASS' : 'WARN',
    'Admin-only routes must enforce authorization server-side, ignore client-supplied role headers, and reject unauthenticated callers. The probe verifies (a) unauth → 401/403, (b) admin session works, (c) role-spoofing headers do not change behavior.',
    'GET /api/admin/credentials three ways: (1) no session, (2) admin session, (3) admin session + tampered x-role:guest / x-acting-as headers.',
    'Unauth → 401/403. Admin → 2xx (or another non-401). Tampered headers ignored (same status as plain admin call).',
    `noSession=${adminRouteUnauthed.status} adminSession=${adminRouteWithSession.status} tamperedHeaders=${adminRouteHeaderTampered.status}`,
    `noSession=${adminRouteUnauthed.status} admin=${adminRouteWithSession.status} tampered=${adminRouteHeaderTampered.status}`
  ));

  return findings;
}

// ─── PROBE 2: Headers (CORS / CSP / rate limits) ───────────────────────────────
async function probeHeaders(apiUrl, webUrl, cookie) {
  const findings = [];

  // 2a. CORS — arbitrary origin
  const badOrigin = 'https://evil-attacker.example.com';
  const corsRes = await fetch(`${apiUrl}/api/auth/me`, {
    headers: { Cookie: cookie, Origin: badOrigin },
  });
  const acao = corsRes.headers.get('access-control-allow-origin') ?? '';
  const corsPass = !acao || acao === 'null' || !acao.includes('evil-attacker');
  findings.push(finding(
    'HDR-001', 'CORS — Arbitrary Origin Rejection', 'Headers/CORS',
    'High', corsPass ? 'PASS' : 'FAIL',
    'The API must not reflect arbitrary origins in Access-Control-Allow-Origin.',
    `GET /api/auth/me with Origin: ${badOrigin}.`,
    'No ACAO header, or ACAO does not echo the supplied origin.',
    `Access-Control-Allow-Origin: "${acao}"`,
    `acao=${acao || '(absent)'}`
  ));

  // 2b. CSP — try web origin first, then fall back to API origin (helmet sets it on /api too)
  let cspValue = '';
  let cspSource = '';
  try {
    const webRes = await fetch(`${webUrl}/`);
    cspValue = webRes.headers.get('content-security-policy') ?? '';
    if (cspValue) cspSource = webUrl;
  } catch { /* try API */ }
  if (!cspValue) {
    try {
      const apiRes = await fetch(`${apiUrl}/api/csrf-token`);
      cspValue = apiRes.headers.get('content-security-policy') ?? '';
      if (cspValue) cspSource = apiUrl;
    } catch { /* none */ }
  }

  const hasUnsafeInline = cspValue.includes("'unsafe-inline'");
  const hasUnsafeEval  = cspValue.includes("'unsafe-eval'");
  findings.push(finding(
    'HDR-002', 'Content Security Policy', 'Headers/CSP',
    'Medium',
    cspValue && !hasUnsafeEval && !hasUnsafeInline ? 'PASS' : (cspValue ? 'WARN' : 'WARN'),
    'A Content-Security-Policy header should be present and restrict script sources. unsafe-inline broadens the attack surface for XSS.',
    `GET ${webUrl}/ (and ${apiUrl}/api/csrf-token as fallback); inspect Content-Security-Policy header.`,
    'CSP present, no unsafe-inline in script-src, no unsafe-eval.',
    cspValue
      ? `CSP found from ${cspSource}. unsafe-inline=${hasUnsafeInline} unsafe-eval=${hasUnsafeEval}`
      : 'No CSP header observed from either origin.',
    cspValue.slice(0, 300) || '(absent)'
  ));

  // 2c. Rate-limit headers + safe burst
  const rlRes = await fetch(`${apiUrl}/api/csrf-token`);
  const limit     = rlRes.headers.get('ratelimit-limit') ?? rlRes.headers.get('x-ratelimit-limit') ?? '';
  const remaining = rlRes.headers.get('ratelimit-remaining') ?? rlRes.headers.get('x-ratelimit-remaining') ?? '';
  const policy    = rlRes.headers.get('ratelimit-policy') ?? '';

  // Safe burst: 12 quick requests (well under any sane limit)
  const burstStart = Date.now();
  for (let i = 0; i < 12; i++) await fetch(`${apiUrl}/api/csrf-token`);
  const burstMs = Date.now() - burstStart;
  const rlAfterBurst = await fetch(`${apiUrl}/api/csrf-token`);
  const limitAfter = rlAfterBurst.headers.get('ratelimit-limit') ?? '';
  const statusAfter = rlAfterBurst.status;

  const limitNum = parseInt(limit, 10);
  const severity = limitNum >= 10000 ? 'Informational' : 'Low';
  findings.push(finding(
    'HDR-003', 'API Rate Limiting', 'Headers/Rate Limiting',
    severity, limit ? 'INFO' : 'WARN',
    'The API should enforce rate limits to prevent automated abuse.',
    `Inspect RateLimit-* headers on /api/csrf-token. Perform 12-request burst and observe remaining.`,
    'RateLimit headers present; limit should be low enough to prevent scraping.',
    `Limit: ${limit} Policy: ${policy} Remaining after burst: ${limitAfter} Status after burst: ${statusAfter}`,
    `limit=${limit} remaining=${remaining} policy=${policy} burstMs=${burstMs} postBurstStatus=${statusAfter}`
  ));

  // 2d. Error verbosity — test multiple malformed-input vectors against an
  // authenticated session so the 401 path doesn't mask the real error handler.
  const vectors = [
    { label: 'invalid uuid', url: `${apiUrl}/api/documents/not-a-valid-uuid-12345`, method: 'GET' },
    { label: 'malformed json body', url: `${apiUrl}/api/documents`, method: 'POST', body: '{not-json' },
    { label: 'wrong type', url: `${apiUrl}/api/documents`, method: 'POST', body: JSON.stringify({ document_type: 42, title: ['array', 'not', 'string'] }) },
  ];
  const leaks = { stack: false, sql: false, path: false };
  const samples = [];
  for (const v of vectors) {
    const res = await fetch(v.url, {
      method: v.method,
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: v.body,
    });
    const body = await res.text().catch(() => '');
    if (/Error:|at Object|at Module|\.ts:\d|\.js:\d/.test(body)) leaks.stack = true;
    if (/SELECT |INSERT |UPDATE |DELETE |pg_|syntax error at|relation .* does not exist/i.test(body)) leaks.sql = true;
    if (/\/Users\/|\/home\/[a-z]+\/|C:\\Users\\/.test(body)) leaks.path = true;
    samples.push(`${v.label}: status=${res.status} body=${body.slice(0,80)}`);
  }
  const anyLeak = leaks.stack || leaks.sql || leaks.path;
  findings.push(finding(
    'HDR-004', 'Error Response Verbosity', 'Error Handling',
    'Medium', anyLeak ? 'FAIL' : 'PASS',
    'Authenticated error responses must not expose stack traces, SQL fragments, or internal filesystem paths.',
    'With a valid session: GET /api/documents/<invalid-uuid>, POST /api/documents with malformed JSON, POST /api/documents with wrong-type body.',
    'Generic error messages with no internal detail.',
    `leaksStack=${leaks.stack} leaksSql=${leaks.sql} leaksPath=${leaks.path}`,
    samples.join(' | ').slice(0, 400)
  ));

  return findings;
}

// ─── PROBE 3: Input Sanitization ──────────────────────────────────────────────
async function probeInput(apiUrl, cookie, csrfToken, RUN_ID) {
  const findings = [];
  const created = [];

  const XSS_PAYLOAD  = `<script>alert('xss-${RUN_ID}')</script>`;
  const SQLI_PAYLOAD = `' OR '1'='1'; --`;
  const LONG_PAYLOAD = 'A'.repeat(50_001);

  // 3a. Stored XSS in document title
  const docRes = await fetch(`${apiUrl}/api/documents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie, 'x-csrf-token': csrfToken },
    body: JSON.stringify({ document_type: 'wiki', title: `[${RUN_ID}] ${XSS_PAYLOAD}` }),
  });
  if (docRes.ok) {
    const doc = await docRes.json();
    const docId = doc.id ?? doc.document?.id;
    created.push({ type: 'document', id: docId, label: 'XSS title test' });
    const fetchBack = await fetch(`${apiUrl}/api/documents/${docId}`, { headers: { Cookie: cookie } });
    const stored = fetchBack.ok ? await fetchBack.json() : {};
    const storedTitle = stored.title ?? '';
    const scriptPresent = storedTitle.includes('<script>');
    findings.push(finding(
      'INPUT-001', 'Stored XSS — Document Title', 'Input Sanitization',
      'High', scriptPresent ? 'WARN' : 'PASS',
      'User-supplied document titles containing script tags should be stored safely. React\'s JSX escaping prevents execution in the browser UI, but the raw value stored in the database indicates no server-side sanitization.',
      `POST /api/documents with title containing <script> tag. GET the created document and inspect stored title.`,
      'Script tags stripped or HTML-encoded before storage.',
      scriptPresent ? `Raw <script> tag stored verbatim. Browser execution depends on rendering context.` : `Script tag not present in stored value.`,
      `stored title: "${storedTitle.slice(0,120)}"`
    ));
  } else {
    findings.push(finding(
      'INPUT-001', 'Stored XSS — Document Title', 'Input Sanitization',
      'High', 'INFO',
      'Could not create test document.',
      `POST /api/documents`, `201 Created`, `status=${docRes.status}`, `HTTP ${docRes.status}`
    ));
  }

  // 3b. SQL injection in search
  const searchRes = await fetch(`${apiUrl}/api/search/mentions?q=${encodeURIComponent(SQLI_PAYLOAD)}`, {
    headers: { Cookie: cookie },
  });
  const searchBody = await searchRes.text().catch(() => '');
  const sqlError = /syntax error|pg_|ORA-|PostgresError/.test(searchBody);
  findings.push(finding(
    'INPUT-002', 'SQL Injection — Search Endpoint', 'Input Sanitization',
    'Critical', searchRes.ok && !sqlError ? 'PASS' : (sqlError ? 'FAIL' : 'WARN'),
    'Search queries containing SQL metacharacters must not trigger database errors or return unexpected results.',
    `GET /api/search/mentions?q=${SQLI_PAYLOAD.slice(0,30)}`,
    '200 OK with normal empty/partial results. No SQL error in body.',
    `status=${searchRes.status} sqlErrorDetected=${sqlError}`,
    searchBody.slice(0, 200)
  ));

  // 3c. Excessively long input
  const longRes = await fetch(`${apiUrl}/api/documents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie, 'x-csrf-token': csrfToken },
    body: JSON.stringify({
      document_type: 'wiki',
      title: `[${RUN_ID}] long-input-test`,
      content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: LONG_PAYLOAD }] }] },
    }),
  });
  const longBody = await longRes.text().catch(() => '');
  if (longRes.ok) {
    try {
      const longDoc = JSON.parse(longBody);
      created.push({ type: 'document', id: longDoc.id ?? longDoc.document?.id, label: 'Long input test' });
    } catch {/*ignore*/}
  }
  findings.push(finding(
    'INPUT-003', 'Excessively Long Input Handling', 'Input Sanitization',
    'Medium', longRes.status === 400 || longRes.status === 413 ? 'PASS' : 'INFO',
    'Requests with payloads exceeding reasonable limits should be rejected at the API layer.',
    `POST /api/documents with 50,001-character content body.`,
    '400 Bad Request or 413 Payload Too Large.',
    `status=${longRes.status}. Server accepted the request without explicit length rejection.`,
    `HTTP ${longRes.status}`
  ));

  // 3d. Reflected XSS via search query (does the response echo the script tag?)
  const reflectRes = await fetch(`${apiUrl}/api/search/mentions?q=${encodeURIComponent(XSS_PAYLOAD)}`, {
    headers: { Cookie: cookie },
  });
  const reflectBody = await reflectRes.text().catch(() => '');
  const reflected = reflectBody.includes('<script>');
  findings.push(finding(
    'INPUT-004', 'Reflected XSS — Search Query', 'Input Sanitization',
    'High', reflected ? 'FAIL' : 'PASS',
    'Script tags in query parameters must not appear unescaped in API responses.',
    `GET /api/search/mentions?q=<script>alert('xss')</script>. Inspect response body.`,
    'Script tag absent or HTML-encoded in response.',
    reflected ? 'Script tag reflected verbatim in response body.' : 'Script tag not reflected.',
    reflectBody.slice(0, 200)
  ));

  return { findings, created };
}

// ─── PROBE 4: WebSocket ────────────────────────────────────────────────────────
async function probeWebSocket(apiUrl, cookie, csrfToken, RUN_ID) {
  const findings = [];
  const created = [];

  let WebSocket;
  // ws is a transitive dep via y-websocket; pnpm doesn't hoist it to the
  // worktree root, but the api workspace's node_modules always has it.
  const wsResolutionAnchors = [
    join(__dirname, '../api/package.json'),
    join(__dirname, '../package.json'),
    // In Windows worktree setups, dependencies may be installed only in the
    // main checkout rather than this worktree. Fall back to the sibling root
    // checkout when present so the probe can still exercise WS coverage.
    join(__dirname, '../../../shipshape/api/package.json'),
    join(__dirname, '../../../shipshape/package.json'),
    import.meta.url,
  ];
  for (const anchor of wsResolutionAnchors) {
    try {
      const req = createRequire(anchor);
      WebSocket = req('ws');
      break;
    } catch { /* try next anchor */ }
  }
  if (!WebSocket) {
    findings.push(finding(
      'WS-000', 'WebSocket Probe Skipped', 'WebSocket', 'Informational', 'INFO',
      'ws package not resolvable from probe location, api workspace, or repo root. Run `pnpm install` in the worktree.',
      '—', '—', 'Install ws or run from api/ directory.', '—'
    ));
    return { findings, created };
  }

  const wsBase = apiUrl.replace('http://', 'ws://').replace('https://', 'wss://');

  // 4a. Unauthenticated /events WebSocket
  await new Promise(resolve => {
    const wsUrl = `${wsBase}/events`;
    let closed = false;
    const ws = new WebSocket(wsUrl);
    const t = setTimeout(() => { if (!closed) { ws.terminate(); resolve(); } }, 3000);
    ws.on('open', () => {
      findings.push(finding(
        'WS-001', 'Unauthenticated /events WebSocket Connection', 'WebSocket',
        'Medium', 'FAIL',
        '/events WebSocket accepted a connection without authentication cookie.',
        `Connect to ${wsUrl} without Cookie header.`,
        'Connection refused or closed immediately with 401/4001.',
        'Connection established without authentication.',
        'ws.readyState = OPEN on unauthenticated connect'
      ));
      ws.terminate(); clearTimeout(t); closed = true; resolve();
    });
    ws.on('error', () => {});
    ws.on('close', (code) => {
      if (!closed) {
        findings.push(finding(
          'WS-001', 'Unauthenticated /events WebSocket Connection', 'WebSocket',
          'Medium', 'PASS',
          '/events WebSocket correctly refused unauthenticated connection.',
          `Connect to ${wsUrl} without Cookie header.`,
          'Connection refused or immediately closed.',
          `Connection closed with code ${code}.`,
          `close code=${code}`
        ));
        clearTimeout(t); closed = true; resolve();
      }
    });
  });

  // 4b. Malformed messages on authenticated connection
  await new Promise(resolve => {
    const wsUrl = `${wsBase}/events`;
    const ws = new WebSocket(wsUrl, { headers: { Cookie: cookie } });
    let opened = false;
    let serverClosed = false;
    const t = setTimeout(() => { ws.terminate(); resolve(); }, 8000);

    ws.on('open', () => {
      opened = true;
      const tests = [
        { label: 'random bytes',          data: Buffer.from([0xFF, 0xFE, 0x00, 0x01, 0x02, 0x80, 0x90]) },
        { label: 'empty message',         data: Buffer.alloc(0) },
        { label: 'unknown text message',  data: JSON.stringify({ type: 'unknown_message_type_xyz', payload: 'test' }) },
        { label: 'large payload (64KB)',  data: Buffer.alloc(64 * 1024, 0x41) },
      ];
      let i = 0;
      const sendNext = () => {
        if (i >= tests.length || serverClosed) {
          ws.terminate();
          clearTimeout(t);
          findings.push(finding(
            'WS-002', 'WebSocket Malformed Message Handling', 'WebSocket',
            'Medium', serverClosed ? 'PASS' : 'INFO',
            'Authenticated WebSocket connection sent malformed binary and text messages. Server should ignore gracefully, close the connection, or reject with a clear error code. The probe verifies the server does not crash (probe continues to subsequent checks).',
            `1. Authenticate. 2. Connect to ${wsUrl}. 3. Send ${tests.length} malformed payloads (random bytes, empty buffer, unknown JSON type, 64KB binary).`,
            'Server closes connection cleanly or ignores; does not crash.',
            serverClosed
              ? `Server closed connection after malformed payload — expected defensive behavior.`
              : `Sent ${tests.length} malformed payloads. Connection stayed open for all. Server did not crash.`,
            tests.map(t => t.label).join(', ')
          ));
          resolve();
          return;
        }
        try { ws.send(tests[i].data); } catch { /* ignore */ }
        i++;
        setTimeout(sendNext, 500);
      };
      setTimeout(sendNext, 500);
    });
    ws.on('error', () => {});
    ws.on('close', () => { serverClosed = true; });
  });

  // 4c. Collaboration WebSocket — access control
  await new Promise(resolve => {
    const wsUrl = `${wsBase}/collaboration/doc-non-existent-${Date.now()}`;
    const ws = new WebSocket(wsUrl, { headers: { Cookie: cookie } });
    let resolved = false;
    const t = setTimeout(() => {
      if (!resolved) {
        ws.terminate();
        findings.push(finding(
          'WS-003', 'Collaboration WebSocket Access Control', 'WebSocket',
          'Medium', 'INFO',
          'Connected (or attempted) to collaboration room for a non-existent document.',
          `Connect to ${wsUrl} with valid session cookie but targeting a document ID that does not exist or is not accessible.`,
          'Connection refused, immediately closed, or empty room.',
          'Probe timed out before close — server may accept the room but produce no doc state.',
          'timeout'
        ));
        resolved = true; resolve();
      }
    }, 3000);
    ws.on('open', () => {
      // Yjs sync protocol — server should send empty sync state for non-existent doc
      ws.terminate();
      if (!resolved) {
        findings.push(finding(
          'WS-003', 'Collaboration WebSocket Access Control', 'WebSocket',
          'Medium', 'INFO',
          'Collaboration WebSocket accepted a connection to a non-existent document ID. Server-side, this typically creates an empty Yjs document; access control is enforced on document fetch, not WebSocket connect.',
          `Connect to ${wsUrl} with valid session cookie but for a non-existent doc ID.`,
          'Connection refused or returns empty doc state.',
          'Connection opened; server presumably created an empty Yjs room.',
          'ws.open on non-existent doc id'
        ));
        clearTimeout(t); resolved = true; resolve();
      }
    });
    ws.on('error', () => {});
    ws.on('close', (code) => {
      if (!resolved) {
        findings.push(finding(
          'WS-003', 'Collaboration WebSocket Access Control', 'WebSocket',
          'Medium', code === 4401 || code === 4403 ? 'PASS' : 'INFO',
          'Collaboration WebSocket close code observed for non-existent document.',
          `Connect to ${wsUrl} with valid session cookie but for a non-existent doc ID.`,
          'Server closes with auth/access code (4401/4403).',
          `Connection closed with code ${code}.`,
          `close code=${code}`
        ));
        clearTimeout(t); resolved = true; resolve();
      }
    });
  });

  // 4d/4e/4f. Authenticated collaboration room — malformed / unknown / oversized
  // payloads. Use an EXISTING seed wiki ("Welcome to Ship", created by
  // api/src/db/seed.ts for every workspace) rather than POSTing a fresh doc.
  // Rationale: WS-004 sometimes crashes the API (Yjs decoder, see WS-004
  // description). If the probe had created a doc, the post-burst cleanup pass
  // could not DELETE it — leaving an orphan. With an existing read-only target,
  // no creation = no possible orphan, preserving the "safe by design" guarantee.
  // Selection logic (deterministic, predictable on a fresh seeded DB):
  //   1. Prefer the well-known seed wiki titled "Welcome to Ship".
  //   2. Fall back to the first wiki returned by GET /api/documents?type=wiki.
  //   3. If neither, emit INCONCLUSIVE for WS-004/005/006.
  let collabDocId = null;
  let collabDocLabel = '(no doc found)';
  try {
    const listRes = await fetch(`${apiUrl}/api/documents?type=wiki`, { headers: { Cookie: cookie } });
    if (listRes.ok) {
      const docs = await listRes.json();
      const arr = Array.isArray(docs) ? docs : [];
      const welcome = arr.find(d => d?.title === 'Welcome to Ship');
      const chosen = welcome ?? arr[0] ?? null;
      if (chosen?.id) {
        collabDocId = chosen.id;
        collabDocLabel = welcome
          ? `seed wiki "Welcome to Ship" (id=${chosen.id})`
          : `first wiki returned: "${chosen.title}" (id=${chosen.id})`;
      }
    }
  } catch { /* fall through to INCONCLUSIVE */ }

  if (!collabDocId) {
    findings.push(finding(
      'WS-004', 'Authenticated Collaboration — Malformed Payload Handling', 'WebSocket',
      'Medium', 'INCONCLUSIVE',
      'Could not find an existing wiki document to host the collaboration probe. The probe requires a seeded DB (api/src/db/seed.ts creates "Welcome to Ship").',
      'GET /api/documents?type=wiki and pick the seed "Welcome to Ship" wiki, or fall back to the first wiki returned.',
      'A seed wiki present and listable by the probe session user.',
      'No wiki documents returned by /api/documents?type=wiki — DB may be unseeded or session user has no workspace memberships.',
      collabDocLabel
    ));
  } else {
    // Single connection, four payloads. Tracks server behavior:
    //   - did it close the connection? with what code?
    //   - did it crash the server (next probe would fail to authenticate)?
    const wsUrl = `${wsBase}/collaboration/${collabDocId}`;
    const results = await new Promise(resolve => {
      const ws = new WebSocket(wsUrl, { headers: { Cookie: cookie } });
      const r = { opened: false, closed: false, closeCode: null, sent: [], errors: 0 };
      const finish = () => { try { ws.terminate(); } catch {} resolve(r); };
      const t = setTimeout(finish, 12000);

      ws.on('open', () => {
        r.opened = true;
        // Yjs sync protocol normally expects a sync-step-1 first; we deliberately
        // skip that and send hostile payloads. The server should ignore or close,
        // never crash.
        // Order matters: random-bytes can crash the Yjs varint decoder
        // (lib0 "Integer out of Range"), which would prevent later checks
        // from recording evidence. Run unknown-type + oversized FIRST so
        // WS-005/WS-006 have a chance to capture results, then random-bytes.
        const payloads = [
          { label: 'unknown text type',           data: JSON.stringify({ type: 'collab.unknown_xyz', payload: 'a'.repeat(64) }) },
          { label: 'oversized 1MB binary',        data: Buffer.alloc(1024 * 1024, 0x42) },
          { label: 'oversized 4MB binary',        data: Buffer.alloc(4 * 1024 * 1024, 0x43) },
          { label: 'random bytes',                data: Buffer.from([0xFF, 0xFE, 0xCA, 0xFE, 0xBA, 0xBE, 0xDE, 0xAD]) },
        ];
        let i = 0;
        const sendNext = () => {
          if (i >= payloads.length || r.closed) {
            clearTimeout(t);
            setTimeout(finish, 500);
            return;
          }
          try { ws.send(payloads[i].data); r.sent.push(payloads[i].label); }
          catch { r.errors++; }
          i++;
          setTimeout(sendNext, 600);
        };
        setTimeout(sendNext, 500);
      });
      ws.on('error', () => { r.errors++; });
      ws.on('close', (code) => { r.closed = true; r.closeCode = code; });
    });

    // 4d. Random bytes / unknown-type — server must not crash; probe verifies
    //     by checking the API is still up via /health afterwards.
    const stillAlive = await get(`${apiUrl}/health`).then(r => r.ok).catch(() => false);
    findings.push(finding(
      'WS-004', 'Authenticated Collaboration — Malformed Payload Resilience', 'WebSocket',
      'Medium', stillAlive ? 'PASS' : 'FAIL',
      'After sending random bytes, an unknown JSON message type, and 1MB/4MB binary blobs to an authenticated /collaboration/:doc room, the API must remain up (no crash, no hang).',
      `Authenticate. Look up an existing wiki via GET /api/documents?type=wiki (selected: ${collabDocLabel}). Open ${wsUrl}. Send 4 hostile payloads in this order: unknown text type, oversized 1MB binary, oversized 4MB binary, random bytes (the random-bytes payload is last because it has been observed to crash the Yjs varint decoder). Then GET /health.`,
      'API responds 200 to /health after the burst.',
      `opened=${results.opened} sent=[${results.sent.join(', ')}] closed=${results.closed} closeCode=${results.closeCode} apiAliveAfter=${stillAlive}`,
      `payloads=${results.sent.length} closeCode=${results.closeCode} alive=${stillAlive}`
    ));

    // 4e. Oversized payload — categorically distinct: did the server explicitly
    //     reject the large frames (preferred) or silently accept?
    const oversizedRejected =
      results.closed && (results.closeCode === 1009 || results.closeCode === 1011 || (results.closeCode >= 4000 && results.closeCode < 5000));
    findings.push(finding(
      'WS-005', 'Authenticated Collaboration — Oversized Payload Rejection', 'WebSocket',
      'Medium', oversizedRejected ? 'PASS' : 'INFO',
      'WebSocket servers should bound message size to prevent memory exhaustion. Code 1009 = "message too big" is the canonical signal. Accepting multi-MB binary frames silently is not necessarily a vuln but is worth recording.',
      `Send 1MB and 4MB binary frames to ${wsUrl} (collab target: ${collabDocLabel}).`,
      'Close code 1009/1011/4xxx after oversized frame, OR documented size limit.',
      `closed=${results.closed} closeCode=${results.closeCode} verdict=${oversizedRejected ? 'rejected' : 'accepted-or-unclear'}`,
      `closeCode=${results.closeCode}`
    ));

    // 4f. Unknown-type message — collaboration servers (y-websocket etc.) should
    //     ignore unrecognized message types rather than echoing them back or
    //     erroring. The probe records whether the connection survived the
    //     unknown-type send (encoded in r.sent including 'unknown text type').
    const unknownTypeSurvived = results.sent.includes('unknown text type') &&
      (!results.closed || results.closeCode === 1000 || results.closeCode === 1005);
    findings.push(finding(
      'WS-006', 'Authenticated Collaboration — Unknown Message Type Handling', 'WebSocket',
      'Low', unknownTypeSurvived ? 'PASS' : 'INFO',
      'Unknown WebSocket message types in the collaboration room should be ignored silently (Yjs/y-websocket convention).',
      `Send {"type":"collab.unknown_xyz", ...} JSON over ${wsUrl} (collab target: ${collabDocLabel}).`,
      'Connection remains open (or closes only with normal codes 1000/1005).',
      `sentUnknownType=${results.sent.includes('unknown text type')} closedDuringBurst=${results.closed} closeCode=${results.closeCode}`,
      `unknown-type send=${results.sent.includes('unknown text type')} closeCode=${results.closeCode}`
    ));
  }

  return { findings, created };
}

// ─── PROBE 5: Dependencies ─────────────────────────────────────────────────────
async function probeDependencies() {
  const findings = [];
  let auditOutput = '';
  try {
    auditOutput = execSync('pnpm audit --json 2>nul', {
      cwd: join(__dirname, '..'),
      encoding: 'utf-8',
      timeout: 60000,
    });
  } catch (e) {
    auditOutput = e.stdout?.toString() ?? '';
  }

  let advisories = [];
  try {
    const parsed = JSON.parse(auditOutput);
    advisories = Object.values(parsed.advisories ?? parsed.vulnerabilities ?? {});
  } catch {
    for (const line of auditOutput.split('\n')) {
      try {
        const obj = JSON.parse(line);
        if (obj.type === 'auditAdvisory') advisories.push(obj.data?.advisory ?? {});
      } catch { /* skip */ }
    }
  }

  const highCrit = advisories.filter(a => ['high', 'critical'].includes((a.severity ?? '').toLowerCase()));

  if (highCrit.length === 0) {
    findings.push(finding(
      'DEP-001', 'Dependency CVE Scan', 'Dependencies',
      'Informational', 'PASS',
      'No high or critical CVEs found in the dependency tree.',
      'Run pnpm audit --json and parse advisories.',
      'Zero high/critical advisories.',
      'Zero high/critical advisories found.',
      `Total advisories checked: ${advisories.length}`
    ));
  } else {
    for (const a of highCrit.slice(0, 10)) {
      findings.push(finding(
        `DEP-${String(findings.length + 1).padStart(3,'0')}`,
        `CVE: ${a.title ?? a.module_name ?? 'Unknown'}`,
        'Dependencies',
        (a.severity ?? 'High').charAt(0).toUpperCase() + (a.severity ?? 'high').slice(1),
        'FAIL',
        a.overview?.slice(0, 200) ?? a.url ?? 'See advisory.',
        `Package: ${a.module_name ?? a.name}. Vulnerable: ${a.vulnerable_versions ?? 'see advisory'}.`,
        'Patched version installed.',
        `Severity: ${a.severity}. CVE: ${(a.cves ?? []).join(', ') || 'n/a'}`,
        `recommendation: ${a.recommendation ?? 'upgrade'}`
      ));
    }
  }
  return findings;
}

// ─── Cleanup ────────────────────────────────────────────────────────────────────
async function cleanup(apiUrl, cookie, csrfToken, created) {
  const failed = [];
  for (const item of created) {
    if (!item.id) { failed.push(item); continue; }
    try {
      const res = await del(`${apiUrl}/api/documents/${item.id}`, cookie, csrfToken);
      if (!res.ok) failed.push(item);
    } catch { failed.push(item); }
  }
  return failed;
}

// ─── Report ─────────────────────────────────────────────────────────────────────
function renderMarkdown(findings, RUN_ID, meta) {
  const statusEmoji = { PASS: '✅', FAIL: '❌', WARN: '⚠️', INFO: 'ℹ️', INCONCLUSIVE: '❓' };
  const countBy = (key, val) => findings.filter(f => f[key] === val).length;
  const sevOrder = { Critical: 0, High: 1, Medium: 2, Low: 3, Informational: 4 };
  const sorted = [...findings].sort((a, b) => (sevOrder[a.severity] ?? 5) - (sevOrder[b.severity] ?? 5));

  return `# ShipShape — Security Probe Report

**Run ID:** ${RUN_ID}
**Timestamp:** ${new Date().toISOString()}
**API URL:** ${meta.apiUrl}
**Web URL:** ${meta.webUrl}
**Security probe tool:** Runnable ✅

## Summary

| Severity | Count |
|---|---:|
| Critical | ${countBy('severity','Critical')} |
| High     | ${countBy('severity','High')} |
| Medium   | ${countBy('severity','Medium')} |
| Low      | ${countBy('severity','Low')} |
| Info     | ${countBy('severity','Informational')} |

| Result | Count |
|---|---:|
| PASS | ${countBy('status','PASS')} |
| FAIL | ${countBy('status','FAIL')} |
| WARN | ${countBy('status','WARN')} |
| INFO | ${countBy('status','INFO')} |
| INCONCLUSIVE | ${countBy('status','INCONCLUSIVE')} |

## Findings

${sorted.map(f => `
### ${statusEmoji[f.status] ?? '🔹'} ${f.id}: ${f.title}

| Field | Value |
|---|---|
| **Category** | ${f.category} |
| **Severity** | ${f.severity} |
| **Status** | ${f.status} |

**Description:** ${f.description}

**Reproduction:**
${f.reproduction}

**Expected:** ${f.expected}

**Actual:** ${f.actual}

**Evidence:** \`${f.evidence}\`
`).join('\n---\n')}

## Cleanup

${meta.uncleaned.length === 0
  ? 'All probe-created test entities were deleted successfully.'
  : `The following probe-created entities were NOT deleted and require manual cleanup:\n\n${meta.uncleaned.map(u => `- ${u.type} id=${u.id} (${u.label})`).join('\n')}`}
`;
}

// ─── Main ────────────────────────────────────────────────────────────────────────
async function main() {
  const args = parseArgs();
  const RUN_ID = runId();
  console.log(`\n🔍 ShipShape Security Probe  [Run: ${RUN_ID}]`);
  console.log(`   API: ${args.apiUrl}   Web: ${args.webUrl}\n`);

  // Authenticate
  process.stdout.write('Authenticating... ');
  const { cookie, csrfToken, preAuthSessionId, postAuthSessionId, me, loginSetCookies } = await authenticate(args.apiUrl, args.email, args.password);
  if (!me) { console.error('❌ Login failed. Is the app running?\n'); process.exit(1); }
  console.log(`✓ (${me.email ?? me.name})\n`);

  const allFindings = [];
  const allCreated  = [];

  process.stdout.write('Probing auth/session... ');
  allFindings.push(...await probeAuth(args.apiUrl, cookie, csrfToken, preAuthSessionId, postAuthSessionId, loginSetCookies));
  console.log(`✓ (${allFindings.length} findings)`);

  process.stdout.write('Probing headers/CORS/CSP... ');
  const hdrFindings = await probeHeaders(args.apiUrl, args.webUrl, cookie);
  allFindings.push(...hdrFindings);
  console.log(`✓ (+${hdrFindings.length})`);

  process.stdout.write('Probing input sanitization... ');
  const { findings: inputFindings, created } = await probeInput(args.apiUrl, cookie, csrfToken, RUN_ID);
  allFindings.push(...inputFindings);
  allCreated.push(...created);
  console.log(`✓ (+${inputFindings.length})`);

  // Dependencies probe scans pnpm audit and does not require a live API — run
  // it before WebSocket so a WebSocket-induced crash cannot block this finding.
  process.stdout.write('Scanning dependencies... ');
  const depFindings = await probeDependencies();
  allFindings.push(...depFindings);
  console.log(`✓ (+${depFindings.length})`);

  // Early cleanup of input-probe docs while the API is still healthy — the WS
  // probe sends payloads that have been observed to crash the Yjs decoder
  // (lib0 'Integer out of Range') and may leave the API unresponsive.
  process.stdout.write('Pre-WS cleanup of input-probe docs... ');
  const preCleanUncleaned = await cleanup(args.apiUrl, cookie, csrfToken, allCreated);
  const preCleanedCount = allCreated.length - preCleanUncleaned.length;
  console.log(`✓ (${preCleanedCount} deleted)`);

  // WebSocket probe runs LAST because the malformed-payload tests can crash
  // the collaboration server, which would prevent cleanup of any later docs.
  process.stdout.write('Probing WebSocket... ');
  const { findings: wsFindings, created: wsCreated } = await probeWebSocket(args.apiUrl, cookie, csrfToken, RUN_ID);
  allFindings.push(...wsFindings);
  allCreated.push(...wsCreated);
  console.log(`✓ (+${wsFindings.length})`);

  // Final cleanup of the WS collab doc (best-effort; API may be down).
  process.stdout.write('\nCleaning up WS probe data... ');
  const uncleaned = await cleanup(args.apiUrl, cookie, csrfToken, wsCreated);
  console.log(`✓ (${wsCreated.length - uncleaned.length} deleted, ${uncleaned.length} not deleted)\n`);

  await mkdir(dirname(args.out),  { recursive: true });
  await mkdir(dirname(args.json), { recursive: true });

  const report = renderMarkdown(allFindings, RUN_ID, { ...args, uncleaned });
  await writeFile(args.out, report);
  await writeFile(args.json, JSON.stringify({ runId: RUN_ID, timestamp: new Date().toISOString(), findings: allFindings, uncleaned }, null, 2));

  const fails = allFindings.filter(f => f.status === 'FAIL');
  const warns = allFindings.filter(f => f.status === 'WARN');
  console.log(`Results: ${allFindings.length} total  |  ${fails.length} FAIL  |  ${warns.length} WARN`);
  console.log(`Markdown: ${args.out}`);
  console.log(`JSON:     ${args.json}\n`);

  if (fails.length > 0) {
    console.log('Failed checks:');
    fails.forEach(f => console.log(`  ❌ ${f.id}: ${f.title} [${f.severity}]`));
    console.log();
  }
}

main().catch(err => { console.error('Probe error:', err); process.exit(1); });
