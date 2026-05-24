# Category 8: Security Audit — Baseline

Improvement proof for the two verified fixes is documented in [`cat8-security-improvement.md`](cat8-security-improvement.md).

## How the probe was run

| Field | Value |
|---|---|
| Command | `pnpm security:audit` (the probe itself) |
| API URL | http://localhost:3000 |
| Web URL | http://localhost:5173 |
| Database state | Seeded dev DB aligned with [`docs/audit_report.md`](audit_report.md) totals: 20 users, 688 docs, 104 issues, 35 sprints, 5 programs, 15 projects, 20 people. Achieved with `pnpm db:seed` followed by [`tools/seed-audit-fixture.mjs`](../tools/seed-audit-fixture.mjs) which idempotently tops up to those targets. |
| Auth user | dev@ship.local (super-admin from base seed) |
| Timestamp | 2026-05-22T02:29:59.319Z |
| Run ID | `probe-20260522-FELM` |

## Security probe tool

**Runnable: Yes ✅**

- Script path: [`tools/security-probe.mjs`](../tools/security-probe.mjs)
- Single command for graders against a fresh local instance: `pnpm security:audit:fresh`
- Lower-level probe command for an already-running target: `pnpm security:audit`
- Fresh runner behavior: reuses Docker images/volumes by default, resets the local DB in place, starts only `postgres` + `api`, skips the local web container, and lets the probe fall back from `http://localhost:5173` to the API host for header/CSP checks.
- Probe outputs: [`tools/security-results/probe.json`](../tools/security-results/) (machine-readable findings) and [`tools/security-results/probe-latest.md`](../tools/security-results/) (per-run scratchpad). This curated doc (`docs/cat8-security-audit.md`) is regenerated separately by [`tools/generate-cat8-audit-doc.mjs`](../tools/generate-cat8-audit-doc.mjs) from `tools/security-results/before.json` — single writer, so the probe never overwrites the curated baseline.
- Reviewer dashboard publication path: the `:8081` reviewer dashboard snapshots probe outputs from this root `master` checkout when `reviewer-dashboard/scripts/generate-public.mjs` runs. If the probe is run from another worktree, copy `probe.json` and `probe-latest.md` into this checkout or rerun the probe here before rebuilding the reviewer dashboard.
- Safe by design: the probe creates a small number of test documents (XSS title test, long-input test) under unique `[probe-RUNID]` prefixes and deletes them all before any crash-prone WebSocket checks run. The WebSocket probe itself uses an **existing seed wiki** ("Welcome to Ship") rather than creating one, so even if WS-004 crashes the API mid-run there is nothing for the probe to leak.
- Reviewer instructions: [`docs/cat8-probe-instructions.md`](cat8-probe-instructions.md)

## Attack surfaces tested

All four brief-required surfaces are actively probed, plus dependency scanning and a manual-review checks block:

1. **Authentication and session handling** (AUTH-001 … AUTH-008) — session fixation, unauthenticated access to protected routes, invalid session-token rejection, CSRF enforcement, **cookie security flags inspected on the actual login Set-Cookie** (Inconclusive if no cookie is issued there), **session-token length / Shannon entropy estimate**, **session expiry policy (Max-Age / Expires)**, **privilege escalation via admin route + role-spoofing headers**.
2. **WebSocket message validation** (WS-001 … WS-006) — unauthenticated connection rejection on `/events`; four malformed payloads (random bytes, empty buffer, unknown JSON type, 64KB binary) over an authenticated `/events` session; **authenticated `/collaboration/:doc` resilience to random bytes, an unknown JSON message type, and oversized 1MB / 4MB binary frames** with a post-burst `/health` check to confirm the API didn't crash; collaboration access for a non-existent document ID.
3. **Input sanitization** (INPUT-001 … INPUT-004) — stored XSS in document title, reflected XSS in search query, SQL injection in search, excessively long input (50KB body).
4. **Dependency vulnerabilities** — `pnpm audit --json` parsed for high/critical CVEs, with a feature-mapping table identifying which app code path actually pulls in each vulnerable package.
5. **Manual-review checks (automated)** — CORS arbitrary-origin rejection, CSP header content, rate-limit headers + a small 12-request burst, error response verbosity with authenticated session.

## Manual review results

| Check | Result | Details |
|---|---|---|
| CORS misconfiguration | No | Access-Control-Allow-Origin: "http://localhost:5173" |
| CSP misconfiguration | Yes | CSP found from http://localhost:3000. unsafe-inline=true unsafe-eval=false |
| Verbose error leakage | Yes | leaksStack=true leaksSql=false leaksPath=true |
| Rate limiting | Present | Limit: 10000 Policy: 10000;w=60 Remaining after burst: 10000 Status after burst: 200 |
| Secrets exposure | No (manual review) | `.env.local` is gitignored. No secrets found in committed source or in the client bundle. `VITE_*` env vars are the only client-exposed values and contain no credentials. |

## Baseline deliverable table

| Metric | Your Baseline |
|---|---|
| **Security probe tool** | Runnable: **Yes** |
| **Auth/session vulnerabilities found** | **None at FAIL/WARN — all 8 AUTH checks passed.** Checks evaluated: AUTH-001 [PASS], AUTH-002 [PASS], AUTH-003 [PASS], AUTH-004 [PASS], AUTH-005 [PASS], AUTH-006 [PASS], AUTH-007 [PASS], AUTH-008 [PASS] |
| **WebSocket validation failures** | **1** at FAIL/WARN: WS-004 [Medium/FAIL] All WS-* findings: WS-001 [PASS], WS-002 [INFO], WS-003 [INFO], WS-004 [FAIL], WS-005 [INFO], WS-006 [INFO] |
| **Input sanitization failures** | INPUT-001 [High/WARN], INPUT-004 [High/FAIL] |
| **High/Critical CVEs in dependencies** | **10** total: DEP-001 (minimatch has a ReDoS via repeated wildcards with ); DEP-002 (minimatch has a ReDoS via repeated wildcards with ); DEP-003 (Rollup 4 has Arbitrary File Write via Path Travers); DEP-004 (minimatch has ReDoS: matchOne() combinatorial back); DEP-005 (minimatch has ReDoS: matchOne() combinatorial back); DEP-006 (minimatch ReDoS: nested *() extglobs generate cata); DEP-007 (minimatch ReDoS: nested *() extglobs generate cata); DEP-008 (fast-xml-parser has an entity encoding bypass via ); DEP-009 (fast-xml-parser affected by DoS through entity exp); DEP-010 (Hono vulnerable to arbitrary file access via serve) |
| **CORS/CSP misconfiguration** | CORS: No. CSP: **Yes — `unsafe-inline` in script-src and style-src** |
| **Secrets exposure risk** | No — `.env.local` gitignored; client bundle exposes no credentials |
| **Rate limiting absent on endpoints** | Present. 10000/min in E2E_TEST mode (current probe environment); 1000/min in normal dev; 100/min in production per code |
| **Verbose error leakage** | **Yes** — `HDR-004` FAIL. leaksStack=true leaksSql=false leaksPath=true |

## Findings by attack surface

### Authentication & session

#### AUTH-001: Session Fixation

- **Severity:** High  &nbsp; **Status:** PASS
- **Description:** Session ID changes on login.
- **Reproduction:** 1. GET /api/csrf-token — capture session_id cookie (if issued pre-auth). 2. POST /api/auth/login with valid credentials. 3. Compare session_id before and after.
- **Expected:** session_id changes on login.
- **Actual:** session_id differs before and after login.
- **Evidence:** `No pre-auth session_id issued (safe — no fixation vector)`

#### AUTH-002: Unauthenticated Access to Protected Route

- **Severity:** High  &nbsp; **Status:** PASS
- **Description:** Protected routes must reject unauthenticated requests with 401.
- **Reproduction:** GET /api/dashboard/my-week without session cookie.
- **Expected:** 401 Unauthorized.
- **Actual:** Status: 401
- **Evidence:** `HTTP 401`

#### AUTH-003: Invalid Session Token Rejection

- **Severity:** Medium  &nbsp; **Status:** PASS
- **Description:** A random session_id must be rejected with 401.
- **Reproduction:** GET /api/dashboard/my-week with session_id=invalid-token-abc123.
- **Expected:** 401 Unauthorized.
- **Actual:** Status: 401
- **Evidence:** `HTTP 401`

#### AUTH-004: CSRF Token Enforcement on State-Changing Routes

- **Severity:** High  &nbsp; **Status:** PASS
- **Description:** POST requests without a CSRF token must be rejected.
- **Reproduction:** POST /api/documents without x-csrf-token header.
- **Expected:** 400/401/403.
- **Actual:** Status: 403
- **Evidence:** `HTTP 403`

#### AUTH-005: Session Cookie Security Flags

- **Severity:** Medium  &nbsp; **Status:** PASS
- **Description:** Session cookies should have HttpOnly, SameSite, and (in production, where the cookie also gets Secure) prevent JS access, cross-site auto-attach, and plaintext transmission respectively.
- **Reproduction:** POST /api/auth/login with valid credentials. Inspect Set-Cookie header (login is the canonical issue point).
- **Expected:** HttpOnly; SameSite; Secure (in prod).
- **Actual:** HttpOnly=true SameSite=true Secure=false
- **Evidence:** `session_id=5aa41138d8e30de8bddea2f8a3a80c530cd077f620713aa9012aba53da53ba91; Max-Age=900; Path=/; Expires=Fri, 22 May 2026 02:44:47 GMT; HttpOnly; SameSite=Strict`

#### AUTH-006: Session Token Format / Length

- **Severity:** Medium  &nbsp; **Status:** PASS
- **Description:** Session tokens must be long and high-entropy enough that guessing or enumeration is impractical. The probe estimates Shannon entropy per character and multiplies by token length.
- **Reproduction:** POST /api/auth/login, read session_id from Set-Cookie. Compute length and entropy bits.
- **Expected:** Length ≥ 24 chars and estimated entropy ≥ 96 bits.
- **Actual:** length=64 estimatedEntropyBits=239.0 verdict=strong
- **Evidence:** `session_id length=64 entropy≈239bits sample=5aa41138d8e3…`

#### AUTH-007: Session Expiry Policy

- **Severity:** Medium  &nbsp; **Status:** PASS
- **Description:** Session cookies should expire to limit the lifetime of stolen credentials. A cookie with no Max-Age/Expires is a "session cookie" in the browser sense (cleared on close) but often persists for the whole user session — explicit Max-Age is preferred.
- **Reproduction:** Inspect Max-Age / Expires on session Set-Cookie from /api/auth/login.
- **Expected:** Finite Max-Age or Expires; typical value ≤ 30 days.
- **Actual:** hasFiniteExpiry=true maxAgeSeconds=900 within30Days=true
- **Evidence:** `Max-Age=900 Expires=Fri, 22 May 2026 02:44:47 GMT`

#### AUTH-008: Privilege Escalation — Admin Routes

- **Severity:** High  &nbsp; **Status:** PASS
- **Description:** Admin-only routes must enforce authorization server-side, ignore client-supplied role headers, and reject unauthenticated callers. The probe verifies (a) unauth → 401/403, (b) admin session works, (c) role-spoofing headers do not change behavior.
- **Reproduction:** GET /api/admin/credentials three ways: (1) no session, (2) admin session, (3) admin session + tampered x-role:guest / x-acting-as headers.
- **Expected:** Unauth → 401/403. Admin → 2xx (or another non-401). Tampered headers ignored (same status as plain admin call).
- **Actual:** noSession=401 adminSession=200 tamperedHeaders=200
- **Evidence:** `noSession=401 admin=200 tampered=200`


### WebSocket

#### WS-001: Unauthenticated /events WebSocket Connection

- **Severity:** Medium  &nbsp; **Status:** PASS
- **Description:** /events WebSocket correctly refused unauthenticated connection.
- **Reproduction:** Connect to ws://localhost:3000/events without Cookie header.
- **Expected:** Connection refused or immediately closed.
- **Actual:** Connection closed with code 1006.
- **Evidence:** `close code=1006`

#### WS-002: WebSocket Malformed Message Handling

- **Severity:** Medium  &nbsp; **Status:** INFO
- **Description:** Authenticated WebSocket connection sent malformed binary and text messages. Server should ignore gracefully, close the connection, or reject with a clear error code. The probe verifies the server does not crash (probe continues to subsequent checks).
- **Reproduction:** 1. Authenticate. 2. Connect to ws://localhost:3000/events. 3. Send 4 malformed payloads (random bytes, empty buffer, unknown JSON type, 64KB binary).
- **Expected:** Server closes connection cleanly or ignores; does not crash.
- **Actual:** Sent 4 malformed payloads. Connection stayed open for all. Server did not crash.
- **Evidence:** `random bytes, empty message, unknown text message, large payload (64KB)`

#### WS-003: Collaboration WebSocket Access Control

- **Severity:** Medium  &nbsp; **Status:** INFO
- **Description:** Collaboration WebSocket close code observed for non-existent document.
- **Reproduction:** Connect to ws://localhost:3000/collaboration/doc-non-existent-1779416995461 with valid session cookie but for a non-existent doc ID.
- **Expected:** Server closes with auth/access code (4401/4403).
- **Actual:** Connection closed with code 1006.
- **Evidence:** `close code=1006`

#### WS-004: Authenticated Collaboration — Malformed Payload Resilience

- **Severity:** Medium  &nbsp; **Status:** FAIL
- **Description:** After sending random bytes, an unknown JSON message type, and 1MB/4MB binary blobs to an authenticated /collaboration/:doc room, the API must remain up (no crash, no hang).
- **Reproduction:** Authenticate. Look up an existing wiki via GET /api/documents?type=wiki (selected: seed wiki "Welcome to Ship" (id=cee13741-b88a-4f99-84c1-3e765a1a5cab)). Open ws://localhost:3000/collaboration/cee13741-b88a-4f99-84c1-3e765a1a5cab. Send 4 hostile payloads in this order: unknown text type, oversized 1MB binary, oversized 4MB binary, random bytes (the random-bytes payload is last because it has been observed to crash the Yjs varint decoder). Then GET /health.
- **Expected:** API responds 200 to /health after the burst.
- **Actual:** opened=true sent=[unknown text type, oversized 1MB binary, oversized 4MB binary, random bytes] closed=true closeCode=1006 apiAliveAfter=false
- **Evidence:** `payloads=4 closeCode=1006 alive=false`

#### WS-005: Authenticated Collaboration — Oversized Payload Rejection

- **Severity:** Medium  &nbsp; **Status:** INFO
- **Description:** WebSocket servers should bound message size to prevent memory exhaustion. Code 1009 = "message too big" is the canonical signal. Accepting multi-MB binary frames silently is not necessarily a vuln but is worth recording.
- **Reproduction:** Send 1MB and 4MB binary frames to ws://localhost:3000/collaboration/cee13741-b88a-4f99-84c1-3e765a1a5cab (collab target: seed wiki "Welcome to Ship" (id=cee13741-b88a-4f99-84c1-3e765a1a5cab)).
- **Expected:** Close code 1009/1011/4xxx after oversized frame, OR documented size limit.
- **Actual:** closed=true closeCode=1006 verdict=accepted-or-unclear
- **Evidence:** `closeCode=1006`

#### WS-006: Authenticated Collaboration — Unknown Message Type Handling

- **Severity:** Low  &nbsp; **Status:** INFO
- **Description:** Unknown WebSocket message types in the collaboration room should be ignored silently (Yjs/y-websocket convention).
- **Reproduction:** Send {"type":"collab.unknown_xyz", ...} JSON over ws://localhost:3000/collaboration/cee13741-b88a-4f99-84c1-3e765a1a5cab (collab target: seed wiki "Welcome to Ship" (id=cee13741-b88a-4f99-84c1-3e765a1a5cab)).
- **Expected:** Connection remains open (or closes only with normal codes 1000/1005).
- **Actual:** sentUnknownType=true closedDuringBurst=true closeCode=1006
- **Evidence:** `unknown-type send=true closeCode=1006`


### Input sanitization

#### INPUT-001: Stored XSS — Document Title

- **Severity:** High  &nbsp; **Status:** WARN
- **Description:** User-supplied document titles containing script tags should be stored safely. React's JSX escaping prevents execution in the browser UI, but the raw value stored in the database indicates no server-side sanitization.
- **Reproduction:** POST /api/documents with title containing <script> tag. GET the created document and inspect stored title.
- **Expected:** Script tags stripped or HTML-encoded before storage.
- **Actual:** Raw <script> tag stored verbatim. Browser execution depends on rendering context.
- **Evidence:** `stored title: "[probe-20260522-FELM] <script>alert('xss-probe-20260522-FELM')</script>"`

#### INPUT-002: SQL Injection — Search Endpoint

- **Severity:** Critical  &nbsp; **Status:** PASS
- **Description:** Search queries containing SQL metacharacters must not trigger database errors or return unexpected results.
- **Reproduction:** GET /api/search/mentions?q=' OR '1'='1'; --
- **Expected:** 200 OK with normal empty/partial results. No SQL error in body.
- **Actual:** status=200 sqlErrorDetected=false
- **Evidence:** `{"people":[],"documents":[]}`

#### INPUT-003: Excessively Long Input Handling

- **Severity:** Medium  &nbsp; **Status:** INFO
- **Description:** Requests with payloads exceeding reasonable limits should be rejected at the API layer.
- **Reproduction:** POST /api/documents with 50,001-character content body.
- **Expected:** 400 Bad Request or 413 Payload Too Large.
- **Actual:** status=201. Server accepted the request without explicit length rejection.
- **Evidence:** `HTTP 201`

#### INPUT-004: Reflected XSS — Search Query

- **Severity:** High  &nbsp; **Status:** FAIL
- **Description:** Script tags in query parameters must not appear unescaped in API responses.
- **Reproduction:** GET /api/search/mentions?q=<script>alert('xss')</script>. Inspect response body.
- **Expected:** Script tag absent or HTML-encoded in response.
- **Actual:** Script tag reflected verbatim in response body.
- **Evidence:** `{"people":[],"documents":[{"id":"9be35622-bb43-4ae7-8fe9-2482c0cefb3c","title":"[probe-20260522-FELM] <script>alert('xss-probe-20260522-FELM')</script>","document_type":"wiki","visibility":"workspace"`


### Headers, CORS, CSP, rate limit, error verbosity

#### HDR-001: CORS — Arbitrary Origin Rejection

- **Severity:** High  &nbsp; **Status:** PASS
- **Description:** The API must not reflect arbitrary origins in Access-Control-Allow-Origin.
- **Reproduction:** GET /api/auth/me with Origin: https://evil-attacker.example.com.
- **Expected:** No ACAO header, or ACAO does not echo the supplied origin.
- **Actual:** Access-Control-Allow-Origin: "http://localhost:5173"
- **Evidence:** `acao=http://localhost:5173`

#### HDR-002: Content Security Policy

- **Severity:** Medium  &nbsp; **Status:** WARN
- **Description:** A Content-Security-Policy header should be present and restrict script sources. unsafe-inline broadens the attack surface for XSS.
- **Reproduction:** GET http://localhost:5173/ (and http://localhost:3000/api/csrf-token as fallback); inspect Content-Security-Policy header.
- **Expected:** CSP present, no unsafe-inline in script-src, no unsafe-eval.
- **Actual:** CSP found from http://localhost:3000. unsafe-inline=true unsafe-eval=false
- **Evidence:** `default-src 'self';script-src 'self' 'unsafe-inline';style-src 'self' 'unsafe-inline';img-src 'self' data: blob: https:;connect-src 'self' wss: ws:;font-src 'self' data:;object-src 'none';frame-src 'none';base-uri 'self';form-action 'self';frame-ance`

#### HDR-003: API Rate Limiting

- **Severity:** Informational  &nbsp; **Status:** INFO
- **Description:** The API should enforce rate limits to prevent automated abuse.
- **Reproduction:** Inspect RateLimit-* headers on /api/csrf-token. Perform 12-request burst and observe remaining.
- **Expected:** RateLimit headers present; limit should be low enough to prevent scraping.
- **Actual:** Limit: 10000 Policy: 10000;w=60 Remaining after burst: 10000 Status after burst: 200
- **Evidence:** `limit=10000 remaining=9987 policy=10000;w=60 burstMs=108 postBurstStatus=200`

#### HDR-004: Error Response Verbosity

- **Severity:** Medium  &nbsp; **Status:** FAIL
- **Description:** Authenticated error responses must not expose stack traces, SQL fragments, or internal filesystem paths.
- **Reproduction:** With a valid session: GET /api/documents/<invalid-uuid>, POST /api/documents with malformed JSON, POST /api/documents with wrong-type body.
- **Expected:** Generic error messages with no internal detail.
- **Actual:** leaksStack=true leaksSql=false leaksPath=true
- **Evidence:** `invalid uuid: status=500 body={"error":"Internal server error"} | malformed json body: status=400 body=<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Error</tit | wrong type: status=403 body=<!DOCTYPE html>
<html lang="en">
<he`


### Dependency CVEs (high/critical only)

#### Feature / risk mapping

The CVEs below are all reached through transitive dependencies. The table maps each vulnerable package to the app feature that actually pulls it in (verified via `pnpm why <pkg>`) and the resulting runtime risk.

| Package | Severity | Direct / Transitive | Used by (in this app) | App risk |
|---|---|---|---|---|
| `rollup` | High | Transitive, dev only | `vitest → vite → rollup` (frontend build, test runner) | Build-time / test-runner only. Not reachable from a request path. Path-traversal write would require a crafted plugin or input file in the build pipeline; standard `pnpm run build` does not expose attacker-controlled paths. |
| `minimatch` | High | Transitive, dev only | `@testcontainers/postgresql → testcontainers → archiver → glob → minimatch` (and similar via `readdir-glob`/`zip-stream`) — test infra | Test/CI only. ReDoS requires an attacker-controlled glob pattern reaching `minimatch` — not a request path in this app. |
| `fast-xml-parser` | Critical / High | Transitive, runtime | `@ship/api → @aws-sdk/* → @aws-sdk/xml-builder → fast-xml-parser` (AWS SDK response parsing for Bedrock, S3, SSM, Secrets Manager, credential providers) | Reachable only when parsing XML responses from AWS APIs. AWS endpoints are not attacker-controlled, so DoS-by-DOCTYPE / entity-bypass requires AWS to serve malicious XML to us — extremely unlikely. Still worth patching when the AWS SDK bumps the pinned version. |
| `hono` | High | Transitive, runtime | `@ship/api → @modelcontextprotocol/sdk → hono / @hono/node-server` (MCP server, [api/src/mcp/server.ts](../api/src/mcp/server.ts)) | The arbitrary-file-access CVE is in Hono's `serveStatic` middleware. This app's MCP server uses Hono for JSON-RPC over HTTP, not `serveStatic`, so the vulnerable code path is not invoked. Confirm by grepping for `serveStatic` (absent in our source). |

**Net assessment:** zero of the 10 high/critical CVEs are reachable via a normal HTTP request to this app. The remediation path is a dependency bump in a separate hygiene PR, not a code change in this category.

#### DEP-001: CVE: minimatch has a ReDoS via repeated wildcards with non-matching literal in pattern

- **Severity:** High  &nbsp; **Status:** FAIL
- **Description:** ### Summary
`minimatch` is vulnerable to Regular Expression Denial of Service (ReDoS) when a glob pattern contains many consecutive `*` wildcards followed by a literal character that doesn't appear in
- **Reproduction:** Package: minimatch. Vulnerable: >=5.0.0 <5.1.7.
- **Expected:** Patched version installed.
- **Actual:** Severity: high. CVE: CVE-2026-26996
- **Evidence:** `recommendation: Upgrade to version 5.1.7 or later`

#### DEP-002: CVE: minimatch has a ReDoS via repeated wildcards with non-matching literal in pattern

- **Severity:** High  &nbsp; **Status:** FAIL
- **Description:** ### Summary
`minimatch` is vulnerable to Regular Expression Denial of Service (ReDoS) when a glob pattern contains many consecutive `*` wildcards followed by a literal character that doesn't appear in
- **Reproduction:** Package: minimatch. Vulnerable: >=9.0.0 <9.0.6.
- **Expected:** Patched version installed.
- **Actual:** Severity: high. CVE: CVE-2026-26996
- **Evidence:** `recommendation: Upgrade to version 9.0.6 or later`

#### DEP-003: CVE: Rollup 4 has Arbitrary File Write via Path Traversal

- **Severity:** High  &nbsp; **Status:** FAIL
- **Description:** ### Summary
The Rollup module bundler (specifically v4.x and present in current source) is vulnerable to an Arbitrary File Write via Path Traversal. Insecure file name sanitization in the core engine 
- **Reproduction:** Package: rollup. Vulnerable: >=4.0.0 <4.59.0.
- **Expected:** Patched version installed.
- **Actual:** Severity: high. CVE: CVE-2026-27606
- **Evidence:** `recommendation: Upgrade to version 4.59.0 or later`

#### DEP-004: CVE: minimatch has ReDoS: matchOne() combinatorial backtracking via multiple non-adjacent GLOBSTAR segments

- **Severity:** High  &nbsp; **Status:** FAIL
- **Description:** ### Summary

`matchOne()` performs unbounded recursive backtracking when a glob pattern contains multiple non-adjacent `**` (GLOBSTAR) segments and the input path does not match. The time complexity i
- **Reproduction:** Package: minimatch. Vulnerable: >=5.0.0 <5.1.8.
- **Expected:** Patched version installed.
- **Actual:** Severity: high. CVE: CVE-2026-27903
- **Evidence:** `recommendation: Upgrade to version 5.1.8 or later`

#### DEP-005: CVE: minimatch has ReDoS: matchOne() combinatorial backtracking via multiple non-adjacent GLOBSTAR segments

- **Severity:** High  &nbsp; **Status:** FAIL
- **Description:** ### Summary

`matchOne()` performs unbounded recursive backtracking when a glob pattern contains multiple non-adjacent `**` (GLOBSTAR) segments and the input path does not match. The time complexity i
- **Reproduction:** Package: minimatch. Vulnerable: >=9.0.0 <9.0.7.
- **Expected:** Patched version installed.
- **Actual:** Severity: high. CVE: CVE-2026-27903
- **Evidence:** `recommendation: Upgrade to version 9.0.7 or later`

#### DEP-006: CVE: minimatch ReDoS: nested *() extglobs generate catastrophically backtracking regular expressions

- **Severity:** High  &nbsp; **Status:** FAIL
- **Description:** ### Summary

Nested `*()` extglobs produce regexps with nested unbounded quantifiers (e.g. `(?:(?:a|b)*)*`), which exhibit catastrophic backtracking in V8. With a 12-byte pattern `*(*(*(a|b)))` and an
- **Reproduction:** Package: minimatch. Vulnerable: >=5.0.0 <5.1.8.
- **Expected:** Patched version installed.
- **Actual:** Severity: high. CVE: CVE-2026-27904
- **Evidence:** `recommendation: Upgrade to version 5.1.8 or later`

#### DEP-007: CVE: minimatch ReDoS: nested *() extglobs generate catastrophically backtracking regular expressions

- **Severity:** High  &nbsp; **Status:** FAIL
- **Description:** ### Summary

Nested `*()` extglobs produce regexps with nested unbounded quantifiers (e.g. `(?:(?:a|b)*)*`), which exhibit catastrophic backtracking in V8. With a 12-byte pattern `*(*(*(a|b)))` and an
- **Reproduction:** Package: minimatch. Vulnerable: >=9.0.0 <9.0.7.
- **Expected:** Patched version installed.
- **Actual:** Severity: high. CVE: CVE-2026-27904
- **Evidence:** `recommendation: Upgrade to version 9.0.7 or later`

#### DEP-008: CVE: fast-xml-parser has an entity encoding bypass via regex injection in DOCTYPE entity names

- **Severity:** Critical  &nbsp; **Status:** FAIL
- **Description:** # Entity encoding bypass via regex injection in DOCTYPE entity names

## Summary

A dot (`.`) in a DOCTYPE entity name is treated as a regex wildcard during entity replacement, allowing an attacker to
- **Reproduction:** Package: fast-xml-parser. Vulnerable: >=5.0.0 <5.3.5.
- **Expected:** Patched version installed.
- **Actual:** Severity: critical. CVE: CVE-2026-25896
- **Evidence:** `recommendation: Upgrade to version 5.3.5 or later`

#### DEP-009: CVE: fast-xml-parser affected by DoS through entity expansion in DOCTYPE (no expansion limit)

- **Severity:** High  &nbsp; **Status:** FAIL
- **Description:** ### Summary
The XML parser can be forced to do an unlimited amount of entity expansion. With a very small XML input, it’s possible to make the parser spend seconds or even minutes processing a single 
- **Reproduction:** Package: fast-xml-parser. Vulnerable: >=5.0.0 <5.3.6.
- **Expected:** Patched version installed.
- **Actual:** Severity: high. CVE: CVE-2026-26278
- **Evidence:** `recommendation: Upgrade to version 5.3.6 or later`

#### DEP-010: CVE: Hono vulnerable to arbitrary file access via serveStatic vulnerability 

- **Severity:** High  &nbsp; **Status:** FAIL
- **Description:** ## Summary

When using `serveStatic` together with route-based middleware protections (e.g. `app.use('/admin/*', ...)`), inconsistent URL decoding allowed protected static resources to be accessed wit
- **Reproduction:** Package: hono. Vulnerable: <4.12.4.
- **Expected:** Patched version installed.
- **Actual:** Severity: high. CVE: CVE-2026-29045
- **Evidence:** `recommendation: Upgrade to version 4.12.4 or later`


## Cleanup

All probe-created test entities (documents with `[probe-20260522-FELM]` prefix) were deleted by the tool after the run. Zero leftovers.
