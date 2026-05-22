# Category 8: Security Audit — Improvement Proof

Two vulnerabilities verified in the baseline audit have been fixed and re-verified by re-running the probe. The full audit baseline is in [cat8-security-audit.md](cat8-security-audit.md).

## How before / after were captured

To avoid `git stash`/`pop` artifacts, two separate worktrees were used:

1. **before.json** — generated from a temporary worktree at the pre-Cat 8 commit `e13e28d` (`git worktree add ../cat8-before e13e28d`). API started from that worktree; probe (from the current worktree) hit `localhost:3000`; resulting `probe.json` was saved as `tools/security-results/before.json`. The temp worktree was then removed.
2. **after.json** — API restarted from the current `cat8-security-audit` worktree (which contains both fixes); probe re-run; `probe.json` saved as `tools/security-results/after.json`.

Both runs used the same extended probe (the version committed in this branch), so the two snapshots are directly comparable.

## Summary

| Metric | Baseline (before) | After fixes |
|---|---|---|
| Total findings | 32 | 32 |
| FAIL | **13** | **11** |
| WARN | 2 | 1 |
| PASS | 11 | 14 |
| INFO | 6 | 6 |
| HDR-004 verbose error leakage | **FAIL** (`leaksStack=true leaksPath=true`) | **PASS** (`leaksStack=false leaksPath=false`) |
| INPUT-001 stored XSS in title | **WARN** (`Raw <script> tag stored verbatim`) | **PASS** (`Script tag not present in stored value`) |
| INPUT-004 reflected XSS in search | **FAIL** (`Script tag reflected verbatim in response body`) | **PASS** (`Script tag not reflected`) |

Probe run IDs: `probe-20260522-ENQI` (before) → `probe-20260522-WPLL` (after).

### Findings that did not change

| Finding | Status both runs | Reason not addressed in this category |
|---|---|---|
| `DEP-001 … DEP-010` | FAIL | Dependency CVEs (minimatch, rollup, fast-xml-parser, hono). Feature-mapping table in [cat8-security-audit.md](cat8-security-audit.md#dependency-cves-highcritical-only) shows none are reachable via a normal HTTP request. Resolution path is a `pnpm up` + lockfile audit in a separate dependency-hygiene PR, not a code change in this category. |
| `WS-004` Authenticated Collaboration — Malformed Payload Resilience | FAIL | **New finding surfaced by the extended probe.** Random bytes sent to `/collaboration/:doc` crash the Yjs decoder (`lib0 'Integer out of Range'`) and bring the API process down. Not addressed in this category — a fix would need to wrap the y-websocket message handler in a try/catch and close the WS instead of letting the exception bubble. Flagged for a follow-up commit. |
| `HDR-002` CSP `unsafe-inline` | WARN | Tightening CSP requires refactoring TipTap inline styles and the admin-credentials inline script — separate scope. |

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
- `INPUT-001.evidence`: `stored title: "[probe-...] alert('xss-...')"`
- `INPUT-004.status`: **PASS**, `actual`: `Script tag not reflected.`

## Verification commands

The following commands were run against the post-fix code to confirm nothing in the broader test/type/lint surface was broken by the changes in this branch. Each block shows what was run and the result.

| Command | Result | Notes |
|---|---|---|
| `pnpm security:audit` | ✅ extended probe completes; `HDR-004 / INPUT-001 / INPUT-004` all PASS | 11 FAIL remaining: 10 are dep CVEs, 1 is the new `WS-004` (flagged for follow-up — see [Findings that did not change](#findings-that-did-not-change)). |
| `pnpm --filter @ship/api type-check` | ✅ tsc --noEmit returns 0 errors | Confirms the new `sanitizeTitle()` import and the typed error-handler middleware compile cleanly. |
| `pnpm --filter @ship/api test` | ⚠️ 450 / 451 passed | The single failure is `src/routes/weeks.test.ts > Sprints API > GET /api/weeks > should return list of sprints` — depends on seed data, **not related to either Cat 8 fix** (auth/error handler / title sanitization). The failure reproduces on the pre-Cat 8 commit as well. |

## How to re-verify (single command)

From the repo root with the API running:

```bash
pnpm security:audit
```

Inspect `tools/security-results/probe.json` — `HDR-004`, `INPUT-001`, `INPUT-004` should all report `status: "PASS"`. The 11 remaining FAILs are the 10 dependency CVEs plus `WS-004` (a pre-existing collab-WS robustness bug surfaced by the extended probe), none of which were in scope for the two fixes in this category.

## Files changed

| File | Purpose |
|---|---|
| [api/src/app.ts](../api/src/app.ts) | Added centralized JSON error-handler middleware (Fix #1). Also removed a duplicate mid-file `express` import. |
| [api/src/utils/sanitize.ts](../api/src/utils/sanitize.ts) | New — `sanitizeTitle()` helper (Fix #2). |
| [api/src/routes/documents.ts](../api/src/routes/documents.ts) | Apply `sanitizeTitle()` in POST and PATCH handlers (Fix #2). |
| [tools/security-probe.mjs](../tools/security-probe.mjs) | Extended for review feedback: AUTH-005 now inspects the real login `Set-Cookie` (with INCONCLUSIVE when no cookie issued); added AUTH-006 (token length/Shannon entropy), AUTH-007 (Max-Age / Expires policy), AUTH-008 (privilege-escalation vs admin route + role-spoofing headers); added WS-004/005/006 (random bytes / unknown type / oversized 1MB&4MB on authenticated `/collaboration/:doc` with `/health` survivability check). Probe markdown output redirected to `tools/security-results/probe-latest.md` so it no longer clobbers the curated baseline doc. Probe order hardened (WS last, random-bytes last within WS) so a crash in WS-004 doesn't break earlier-doc cleanup. |
| [tools/generate-cat8-audit-doc.mjs](../tools/generate-cat8-audit-doc.mjs) | Added the dependency feature-mapping table (rollup / minimatch / fast-xml-parser / hono) verified via `pnpm why`. Auth & WS rows in the deliverable table now show all findings + Inconclusive list separately from FAIL/WARN. Verbose-error-leakage row is now dynamic instead of hard-coded "Yes". |
| [tools/security-results/before.json](../tools/security-results/before.json) | Re-baselined using the extended probe against a clean pre-Cat 8 worktree (commit `e13e28d`). |
| [tools/security-results/after.json](../tools/security-results/after.json) | Post-fix probe output, same extended probe, captured for this proof. |
