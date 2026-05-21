# Category 8: Security Audit — Improvement Proof

Two vulnerabilities verified in the baseline audit have been fixed and re-verified by re-running the probe. The full audit baseline is in [cat8-security-audit.md](cat8-security-audit.md).

## Summary

| Metric | Baseline (before) | After fixes |
|---|---|---|
| FAIL findings | 12 | 10 |
| WARN findings | 3 | 2 |
| PASS findings | 7 | 10 |
| HDR-004 verbose error leakage | **FAIL** (`leaksStack=true leaksPath=true`) | **PASS** (`leaksStack=false leaksPath=false`) |
| INPUT-001 stored XSS in title | **WARN** (`Raw <script> tag stored verbatim`) | **PASS** (`Script tag not present in stored value`) |
| INPUT-004 reflected XSS in search | **FAIL** (`Script tag reflected verbatim in response body`) | **PASS** (`Script tag not reflected`) |

Probe run IDs: `probe-20260521-97CR` (before) → `probe-20260521-O2LV` (after).

The 10 remaining FAIL findings are all dependency CVEs (DEP-001 … DEP-010 — `minimatch`, `rollup`, `fast-xml-parser`, `hono`) — out of scope for this category's manual fixes (would be handled by `pnpm up` + lockfile audit in a separate dependency-hygiene pass).

## Fix #1 — HDR-004 verbose error leakage

### Vulnerability
Express's default error handler returns an HTML error page for unhandled errors. In dev mode the page contains a full stack trace and absolute file paths from the deployed container; in production it leaks the framework name (`<title>Error</title>`) and Express template fingerprint. The probe triggered this with a malformed JSON request body — body-parser's `SyntaxError` was unhandled and produced the default HTML page.

### Reproduction (before)
```
POST /api/documents  (Content-Type: application/json, body: "{ not json }")
→ 400 text/html
   body: <!DOCTYPE html><html lang="en"><head>...<title>Error</title>...
          ...SyntaxError: Unexpected token ... at JSON.parse... at /api/src/...
```

### Code change
Added a centralized JSON error-handling middleware at the end of the middleware chain in [api/src/app.ts](../api/src/app.ts).

```ts
app.use((err: Error & { status?: number; statusCode?: number; type?: string },
         _req: Request, res: Response, _next: NextFunction) => {
  if (res.headersSent) return;
  const status = err.status ?? err.statusCode ??
    (err instanceof SyntaxError && 'body' in err ? 400 : 500);
  let code = 'INTERNAL_ERROR';
  let message = 'An unexpected error occurred.';
  if (status === 400) { code = 'BAD_REQUEST';       message = 'Bad request.'; }
  if (status === 401) { code = 'UNAUTHORIZED';      message = 'Unauthorized.'; }
  if (status === 403) { code = 'FORBIDDEN';         message = 'Forbidden.'; }
  if (status === 404) { code = 'NOT_FOUND';         message = 'Not found.'; }
  if (status === 413) { code = 'PAYLOAD_TOO_LARGE'; message = 'Payload too large.'; }
  console.error('[error-handler]', status, err.message, err.stack);  // server-side only
  res.status(status).json({ success: false, error: { code, message } });
});
```

Key design decisions:
- **Server-side logs keep full detail** (`err.stack`) for operability via `console.error`; the client receives only generic codes.
- **Body-parser SyntaxError → 400** so malformed JSON returns a stable JSON shape instead of HTML.
- **Generic messages by status class** — no echo of `err.message`, request path, SQL, or file paths.
- **Mounted last** so it catches anything not explicitly handled by route code.

### Verification (after)
Same probe payload, after fix:
```
POST /api/documents  (Content-Type: application/json, body: "{ not json }")
→ 400 application/json
   body: {"success":false,"error":{"code":"BAD_REQUEST","message":"Bad request."}}
```

Probe extract from [`tools/security-results/after.json`](../tools/security-results/after.json):
- `HDR-004.status`: **PASS**
- `HDR-004.actual`: `leaksStack=false leaksSql=false leaksPath=false`
- `HDR-004.evidence`: `malformed json body: status=400 body={"success":false,"error":{"code":"BAD_REQUEST","message":"Bad request."}}`

## Fix #2 — INPUT-001 + INPUT-004 stored / reflected XSS via document title

### Vulnerability (one root-cause class, two probe IDs)
The API accepted raw HTML (including `<script>` tags) as a document title and persisted it verbatim. The search endpoint then returned the unmodified title in JSON. Renderers that injected `title` as innerHTML — or any future renderer that does so — would execute attacker-controlled script. Two probe IDs reflect the same root cause:

- **INPUT-001** (stored): `POST /api/documents` accepts `<script>alert(...)</script>` in `title`, stored intact.
- **INPUT-004** (reflected): `GET /api/search?q=<script>` returns the previously stored title in the response body.

### Reproduction (before)
```
POST /api/documents  body={"title":"<script>alert('xss')</script>", ...}
→ 201, title stored as: "<script>alert('xss')</script>"

GET /api/search?q=<script>
→ 200, body includes: {"documents":[{"title":"<script>alert('xss')</script>", ...}]}
```

### Code change
New utility at the write boundary — sanitizing here closes the class for every reader (search, sidebar, breadcrumbs, page-title, any future renderer) without auditing every render path.

[api/src/utils/sanitize.ts](../api/src/utils/sanitize.ts):
```ts
export function sanitizeTitle(input: string): string {
  if (typeof input !== 'string') return '';
  return input.replace(/<[^>]*>?/g, '').replace(/[<>]/g, '').trim();
}
```

Applied in [api/src/routes/documents.ts](../api/src/routes/documents.ts):

- **POST `/api/documents`** — `const safeTitle = sanitizeTitle(title);` then `safeTitle` is bound into the SQL INSERT instead of the raw `title`.
- **PATCH `/api/documents/:id`** — `values.push(sanitizeTitle(data.title))` instead of `values.push(data.title)`.

Strips every HTML tag (titles are plain text in every UI surface) and any residual lone angle brackets, so no markup survives to any renderer.

### Verification (after)
Same probe payloads, after fix:
```
POST /api/documents  body={"title":"[probe-...] <script>alert('xss-...')</script>", ...}
→ 201, title stored as: "[probe-...] alert('xss-...')"  ← <script>...</script> stripped

GET /api/search?q=<script>
→ 200, body: {"people":[],"documents":[]}              ← no matches; tag never persisted
```

Probe extracts from [`tools/security-results/after.json`](../tools/security-results/after.json):
- `INPUT-001.status`: **PASS**, `actual`: `Script tag not present in stored value.`
- `INPUT-001.evidence`: `stored title: "[probe-20260521-O2LV] alert('xss-probe-20260521-O2LV')"`
- `INPUT-004.status`: **PASS**, `actual`: `Script tag not reflected.`

## How to re-verify

From the repo root with the API running:

```bash
pnpm security:audit
```

Inspect `tools/security-results/probe.json` — `HDR-004`, `INPUT-001`, `INPUT-004` should all report `status: "PASS"`. The 10 remaining FAILs are dependency CVEs unrelated to these fixes.

## Files changed

| File | Purpose |
|---|---|
| [api/src/app.ts](../api/src/app.ts) | Added centralized JSON error-handler middleware (Fix #1). Also removed a duplicate mid-file `express` import. |
| [api/src/utils/sanitize.ts](../api/src/utils/sanitize.ts) | New — `sanitizeTitle()` helper (Fix #2). |
| [api/src/routes/documents.ts](../api/src/routes/documents.ts) | Apply `sanitizeTitle()` in POST and PATCH handlers (Fix #2). |
| [tools/security-results/after.json](../tools/security-results/after.json) | Post-fix probe output, captured for this proof. |
