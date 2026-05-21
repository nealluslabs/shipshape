# ShipShape — Security Probe Report

**Run ID:** probe-20260521-O2LV
**Timestamp:** 2026-05-21T22:04:57.063Z
**API URL:** http://localhost:3000
**Web URL:** http://localhost:5173
**Security probe tool:** Runnable ✅

## Summary

| Severity | Count |
|---|---:|
| Critical | 2 |
| High     | 15 |
| Medium   | 8 |
| Low      | 0 |
| Info     | 1 |

| Result | Count |
|---|---:|
| PASS | 10 |
| FAIL | 10 |
| WARN | 2 |
| INFO | 4 |

## Findings


### ✅ INPUT-002: SQL Injection — Search Endpoint

| Field | Value |
|---|---|
| **Category** | Input Sanitization |
| **Severity** | Critical |
| **Status** | PASS |

**Description:** Search queries containing SQL metacharacters must not trigger database errors or return unexpected results.

**Reproduction:**
GET /api/search/mentions?q=' OR '1'='1'; --

**Expected:** 200 OK with normal empty/partial results. No SQL error in body.

**Actual:** status=200 sqlErrorDetected=false

**Evidence:** `{"people":[],"documents":[]}`

---

### ❌ DEP-008: CVE: fast-xml-parser has an entity encoding bypass via regex injection in DOCTYPE entity names

| Field | Value |
|---|---|
| **Category** | Dependencies |
| **Severity** | Critical |
| **Status** | FAIL |

**Description:** # Entity encoding bypass via regex injection in DOCTYPE entity names

## Summary

A dot (`.`) in a DOCTYPE entity name is treated as a regex wildcard during entity replacement, allowing an attacker to

**Reproduction:**
Package: fast-xml-parser. Vulnerable: >=5.0.0 <5.3.5.

**Expected:** Patched version installed.

**Actual:** Severity: critical. CVE: CVE-2026-25896

**Evidence:** `recommendation: Upgrade to version 5.3.5 or later`

---

### ✅ AUTH-001: Session Fixation

| Field | Value |
|---|---|
| **Category** | Authentication |
| **Severity** | High |
| **Status** | PASS |

**Description:** Session ID changes on login.

**Reproduction:**
—

**Expected:** session_id changes on login.

**Actual:** session_id differs before and after login.

**Evidence:** `No pre-auth session_id issued (safe — no fixation vector)`

---

### ✅ AUTH-002: Unauthenticated Access to Protected Route

| Field | Value |
|---|---|
| **Category** | Authentication |
| **Severity** | High |
| **Status** | PASS |

**Description:** Protected routes must reject unauthenticated requests with 401.

**Reproduction:**
GET /api/dashboard/my-week without session cookie.

**Expected:** 401 Unauthorized.

**Actual:** Status: 401

**Evidence:** `HTTP 401`

---

### ✅ AUTH-004: CSRF Token Enforcement on State-Changing Routes

| Field | Value |
|---|---|
| **Category** | Authentication |
| **Severity** | High |
| **Status** | PASS |

**Description:** POST requests without a CSRF token must be rejected.

**Reproduction:**
POST /api/documents without x-csrf-token header.

**Expected:** 400/401/403.

**Actual:** Status: 403

**Evidence:** `HTTP 403`

---

### ✅ HDR-001: CORS — Arbitrary Origin Rejection

| Field | Value |
|---|---|
| **Category** | Headers/CORS |
| **Severity** | High |
| **Status** | PASS |

**Description:** The API must not reflect arbitrary origins in Access-Control-Allow-Origin.

**Reproduction:**
GET /api/auth/me with Origin: https://evil-attacker.example.com.

**Expected:** No ACAO header, or ACAO does not echo the supplied origin.

**Actual:** Access-Control-Allow-Origin: "http://localhost:5173"

**Evidence:** `acao=http://localhost:5173`

---

### ✅ INPUT-001: Stored XSS — Document Title

| Field | Value |
|---|---|
| **Category** | Input Sanitization |
| **Severity** | High |
| **Status** | PASS |

**Description:** User-supplied document titles containing script tags should be stored safely. React's JSX escaping prevents execution in the browser UI, but the raw value stored in the database indicates no server-side sanitization.

**Reproduction:**
POST /api/documents with title containing <script> tag. GET the created document and inspect stored title.

**Expected:** Script tags stripped or HTML-encoded before storage.

**Actual:** Script tag not present in stored value.

**Evidence:** `stored title: "[probe-20260521-O2LV] alert('xss-probe-20260521-O2LV')"`

---

### ✅ INPUT-004: Reflected XSS — Search Query

| Field | Value |
|---|---|
| **Category** | Input Sanitization |
| **Severity** | High |
| **Status** | PASS |

**Description:** Script tags in query parameters must not appear unescaped in API responses.

**Reproduction:**
GET /api/search/mentions?q=<script>alert('xss')</script>. Inspect response body.

**Expected:** Script tag absent or HTML-encoded in response.

**Actual:** Script tag not reflected.

**Evidence:** `{"people":[],"documents":[]}`

---

### ❌ DEP-001: CVE: minimatch has a ReDoS via repeated wildcards with non-matching literal in pattern

| Field | Value |
|---|---|
| **Category** | Dependencies |
| **Severity** | High |
| **Status** | FAIL |

**Description:** ### Summary
`minimatch` is vulnerable to Regular Expression Denial of Service (ReDoS) when a glob pattern contains many consecutive `*` wildcards followed by a literal character that doesn't appear in

**Reproduction:**
Package: minimatch. Vulnerable: >=5.0.0 <5.1.7.

**Expected:** Patched version installed.

**Actual:** Severity: high. CVE: CVE-2026-26996

**Evidence:** `recommendation: Upgrade to version 5.1.7 or later`

---

### ❌ DEP-002: CVE: minimatch has a ReDoS via repeated wildcards with non-matching literal in pattern

| Field | Value |
|---|---|
| **Category** | Dependencies |
| **Severity** | High |
| **Status** | FAIL |

**Description:** ### Summary
`minimatch` is vulnerable to Regular Expression Denial of Service (ReDoS) when a glob pattern contains many consecutive `*` wildcards followed by a literal character that doesn't appear in

**Reproduction:**
Package: minimatch. Vulnerable: >=9.0.0 <9.0.6.

**Expected:** Patched version installed.

**Actual:** Severity: high. CVE: CVE-2026-26996

**Evidence:** `recommendation: Upgrade to version 9.0.6 or later`

---

### ❌ DEP-003: CVE: Rollup 4 has Arbitrary File Write via Path Traversal

| Field | Value |
|---|---|
| **Category** | Dependencies |
| **Severity** | High |
| **Status** | FAIL |

**Description:** ### Summary
The Rollup module bundler (specifically v4.x and present in current source) is vulnerable to an Arbitrary File Write via Path Traversal. Insecure file name sanitization in the core engine 

**Reproduction:**
Package: rollup. Vulnerable: >=4.0.0 <4.59.0.

**Expected:** Patched version installed.

**Actual:** Severity: high. CVE: CVE-2026-27606

**Evidence:** `recommendation: Upgrade to version 4.59.0 or later`

---

### ❌ DEP-004: CVE: minimatch has ReDoS: matchOne() combinatorial backtracking via multiple non-adjacent GLOBSTAR segments

| Field | Value |
|---|---|
| **Category** | Dependencies |
| **Severity** | High |
| **Status** | FAIL |

**Description:** ### Summary

`matchOne()` performs unbounded recursive backtracking when a glob pattern contains multiple non-adjacent `**` (GLOBSTAR) segments and the input path does not match. The time complexity i

**Reproduction:**
Package: minimatch. Vulnerable: >=5.0.0 <5.1.8.

**Expected:** Patched version installed.

**Actual:** Severity: high. CVE: CVE-2026-27903

**Evidence:** `recommendation: Upgrade to version 5.1.8 or later`

---

### ❌ DEP-005: CVE: minimatch has ReDoS: matchOne() combinatorial backtracking via multiple non-adjacent GLOBSTAR segments

| Field | Value |
|---|---|
| **Category** | Dependencies |
| **Severity** | High |
| **Status** | FAIL |

**Description:** ### Summary

`matchOne()` performs unbounded recursive backtracking when a glob pattern contains multiple non-adjacent `**` (GLOBSTAR) segments and the input path does not match. The time complexity i

**Reproduction:**
Package: minimatch. Vulnerable: >=9.0.0 <9.0.7.

**Expected:** Patched version installed.

**Actual:** Severity: high. CVE: CVE-2026-27903

**Evidence:** `recommendation: Upgrade to version 9.0.7 or later`

---

### ❌ DEP-006: CVE: minimatch ReDoS: nested *() extglobs generate catastrophically backtracking regular expressions

| Field | Value |
|---|---|
| **Category** | Dependencies |
| **Severity** | High |
| **Status** | FAIL |

**Description:** ### Summary

Nested `*()` extglobs produce regexps with nested unbounded quantifiers (e.g. `(?:(?:a|b)*)*`), which exhibit catastrophic backtracking in V8. With a 12-byte pattern `*(*(*(a|b)))` and an

**Reproduction:**
Package: minimatch. Vulnerable: >=5.0.0 <5.1.8.

**Expected:** Patched version installed.

**Actual:** Severity: high. CVE: CVE-2026-27904

**Evidence:** `recommendation: Upgrade to version 5.1.8 or later`

---

### ❌ DEP-007: CVE: minimatch ReDoS: nested *() extglobs generate catastrophically backtracking regular expressions

| Field | Value |
|---|---|
| **Category** | Dependencies |
| **Severity** | High |
| **Status** | FAIL |

**Description:** ### Summary

Nested `*()` extglobs produce regexps with nested unbounded quantifiers (e.g. `(?:(?:a|b)*)*`), which exhibit catastrophic backtracking in V8. With a 12-byte pattern `*(*(*(a|b)))` and an

**Reproduction:**
Package: minimatch. Vulnerable: >=9.0.0 <9.0.7.

**Expected:** Patched version installed.

**Actual:** Severity: high. CVE: CVE-2026-27904

**Evidence:** `recommendation: Upgrade to version 9.0.7 or later`

---

### ❌ DEP-009: CVE: fast-xml-parser affected by DoS through entity expansion in DOCTYPE (no expansion limit)

| Field | Value |
|---|---|
| **Category** | Dependencies |
| **Severity** | High |
| **Status** | FAIL |

**Description:** ### Summary
The XML parser can be forced to do an unlimited amount of entity expansion. With a very small XML input, it’s possible to make the parser spend seconds or even minutes processing a single 

**Reproduction:**
Package: fast-xml-parser. Vulnerable: >=5.0.0 <5.3.6.

**Expected:** Patched version installed.

**Actual:** Severity: high. CVE: CVE-2026-26278

**Evidence:** `recommendation: Upgrade to version 5.3.6 or later`

---

### ❌ DEP-010: CVE: Hono vulnerable to arbitrary file access via serveStatic vulnerability 

| Field | Value |
|---|---|
| **Category** | Dependencies |
| **Severity** | High |
| **Status** | FAIL |

**Description:** ## Summary

When using `serveStatic` together with route-based middleware protections (e.g. `app.use('/admin/*', ...)`), inconsistent URL decoding allowed protected static resources to be accessed wit

**Reproduction:**
Package: hono. Vulnerable: <4.12.4.

**Expected:** Patched version installed.

**Actual:** Severity: high. CVE: CVE-2026-29045

**Evidence:** `recommendation: Upgrade to version 4.12.4 or later`

---

### ✅ AUTH-003: Invalid Session Token Rejection

| Field | Value |
|---|---|
| **Category** | Authentication |
| **Severity** | Medium |
| **Status** | PASS |

**Description:** A random session_id must be rejected with 401.

**Reproduction:**
GET /api/dashboard/my-week with session_id=invalid-token-abc123.

**Expected:** 401 Unauthorized.

**Actual:** Status: 401

**Evidence:** `HTTP 401`

---

### ⚠️ AUTH-005: Session Cookie Security Flags

| Field | Value |
|---|---|
| **Category** | Authentication |
| **Severity** | Medium |
| **Status** | WARN |

**Description:** Session cookies should have HttpOnly, SameSite, and (in production) Secure flags.

**Reproduction:**
Inspect Set-Cookie header on authenticated responses.

**Expected:** HttpOnly; SameSite=Strict; Secure (in prod)

**Actual:** HttpOnly=false SameSite=false Secure=false

**Evidence:** `(no set-cookie on this endpoint)`

---

### ⚠️ HDR-002: Content Security Policy

| Field | Value |
|---|---|
| **Category** | Headers/CSP |
| **Severity** | Medium |
| **Status** | WARN |

**Description:** A Content-Security-Policy header should be present and restrict script sources. unsafe-inline broadens the attack surface for XSS.

**Reproduction:**
GET http://localhost:5173/ (and http://localhost:3000/api/csrf-token as fallback); inspect Content-Security-Policy header.

**Expected:** CSP present, no unsafe-inline in script-src, no unsafe-eval.

**Actual:** CSP found from http://localhost:3000. unsafe-inline=true unsafe-eval=false

**Evidence:** `default-src 'self';script-src 'self' 'unsafe-inline';style-src 'self' 'unsafe-inline';img-src 'self' data: blob: https:;connect-src 'self' wss: ws:;font-src 'self' data:;object-src 'none';frame-src 'none';base-uri 'self';form-action 'self';frame-ancestors 'self';script-src-attr 'none';upgrade-insecu`

---

### ✅ HDR-004: Error Response Verbosity

| Field | Value |
|---|---|
| **Category** | Error Handling |
| **Severity** | Medium |
| **Status** | PASS |

**Description:** Authenticated error responses must not expose stack traces, SQL fragments, or internal filesystem paths.

**Reproduction:**
With a valid session: GET /api/documents/<invalid-uuid>, POST /api/documents with malformed JSON, POST /api/documents with wrong-type body.

**Expected:** Generic error messages with no internal detail.

**Actual:** leaksStack=false leaksSql=false leaksPath=false

**Evidence:** `invalid uuid: status=500 body={"error":"Internal server error"} | malformed json body: status=400 body={"success":false,"error":{"code":"BAD_REQUEST","message":"Bad request."}} | wrong type: status=403 body={"success":false,"error":{"code":"FORBIDDEN","message":"Forbidden."}}`

---

### ℹ️ INPUT-003: Excessively Long Input Handling

| Field | Value |
|---|---|
| **Category** | Input Sanitization |
| **Severity** | Medium |
| **Status** | INFO |

**Description:** Requests with payloads exceeding reasonable limits should be rejected at the API layer.

**Reproduction:**
POST /api/documents with 50,001-character content body.

**Expected:** 400 Bad Request or 413 Payload Too Large.

**Actual:** status=201. Server accepted the request without explicit length rejection.

**Evidence:** `HTTP 201`

---

### ✅ WS-001: Unauthenticated /events WebSocket Connection

| Field | Value |
|---|---|
| **Category** | WebSocket |
| **Severity** | Medium |
| **Status** | PASS |

**Description:** /events WebSocket correctly refused unauthenticated connection.

**Reproduction:**
Connect to ws://localhost:3000/events without Cookie header.

**Expected:** Connection refused or immediately closed.

**Actual:** Connection closed with code 1006.

**Evidence:** `close code=1006`

---

### ℹ️ WS-002: WebSocket Malformed Message Handling

| Field | Value |
|---|---|
| **Category** | WebSocket |
| **Severity** | Medium |
| **Status** | INFO |

**Description:** Authenticated WebSocket connection sent malformed binary and text messages. Server should ignore gracefully, close the connection, or reject with a clear error code. The probe verifies the server does not crash (probe continues to subsequent checks).

**Reproduction:**
1. Authenticate. 2. Connect to ws://localhost:3000/events. 3. Send 4 malformed payloads (random bytes, empty buffer, unknown JSON type, 64KB binary).

**Expected:** Server closes connection cleanly or ignores; does not crash.

**Actual:** Sent 4 malformed payloads. Connection stayed open for all. Server did not crash.

**Evidence:** `random bytes, empty message, unknown text message, large payload (64KB)`

---

### ℹ️ WS-003: Collaboration WebSocket Access Control

| Field | Value |
|---|---|
| **Category** | WebSocket |
| **Severity** | Medium |
| **Status** | INFO |

**Description:** Collaboration WebSocket close code observed for non-existent document.

**Reproduction:**
Connect to ws://localhost:3000/collaboration/doc-non-existent-1779401092159 with valid session cookie but for a non-existent doc ID.

**Expected:** Server closes with auth/access code (4401/4403).

**Actual:** Connection closed with code 1006.

**Evidence:** `close code=1006`

---

### ℹ️ HDR-003: API Rate Limiting

| Field | Value |
|---|---|
| **Category** | Headers/Rate Limiting |
| **Severity** | Informational |
| **Status** | INFO |

**Description:** The API should enforce rate limits to prevent automated abuse.

**Reproduction:**
Inspect RateLimit-* headers on /api/csrf-token. Perform 12-request burst and observe remaining.

**Expected:** RateLimit headers present; limit should be low enough to prevent scraping.

**Actual:** Limit: 10000 Policy: 10000;w=60 Remaining after burst: 10000 Status after burst: 200

**Evidence:** `limit=10000 remaining=9989 policy=10000;w=60 burstMs=121 postBurstStatus=200`


## Cleanup

All probe-created test entities were deleted successfully.
