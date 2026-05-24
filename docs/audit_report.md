# Week 4 Audit Report

This report captures baseline measurements for the full 8-category audit before implementation work. It is intended to document current system health, explain how each category was measured, provide concrete baseline numbers, identify weaknesses, and rank the severity or impact of each finding.

Category 8 (Security) is summarized in this report and documented in full detail in [cat8-security-audit.md](cat8-security-audit.md), which contains the complete probe baseline, structured findings, and reviewer-facing probe instructions.

## Audit Scope

- Project: `shipshape`
- Environment:
  - Web app on `http://localhost:5173`
  - API on `http://localhost:3000`
  - Postgres on `localhost:5432`
- Seeded dataset used for performance/runtime auditing:
  - Users: `20`
  - Documents: `688`
  - Issues: `104`
  - Projects: `15`
  - Programs: `5`
  - Sprints: `35`
  - People: `20`

---

## Category 1: Type Safety

### 1. How it was measured

- Scanned `api/`, `web/`, and `shared/` TypeScript source files.
- Excluded generated/build output such as `dist/` and `dev-dist/`.
- Counted:
  - `any`
  - type assertions using `as`
  - non-null assertions `!`
  - `@ts-ignore`
  - `@ts-expect-error`
- Checked `tsconfig.json` strict mode settings in the root config and package configs.
- Broke results down by package and identified highest-density files.

### 2. Baseline numbers

| Metric | Baseline |
|---|---:|
| Total `any` types | 273 |
| Total type assertions (`as`) | 691 |
| Total non-null assertions (`!`) | 329 |
| Total `@ts-ignore` | 0 |
| Total `@ts-expect-error` | 1 |
| Total measured violations | 1,294 |
| Strict mode enabled | Yes |

Package breakdown:

| Package | `any` | `as` | `!` | Directives | Total |
|---|---:|---:|---:|---:|---:|
| `api` | 240 | 317 | 296 | 0 | 853 |
| `web` | 33 | 372 | 33 | 1 | 439 |
| `shared` | 0 | 2 | 0 | 0 | 2 |

Top 5 violation-dense files:

1. `api/src/routes/weeks.ts` - `85`
2. `api/src/__tests__/transformIssueLinks.test.ts` - `66`
3. `api/src/services/accountability.test.ts` - `64`
4. `api/src/__tests__/auth.test.ts` - `63`
5. `api/src/routes/projects.ts` - `51`

### 3. Weaknesses and opportunities

- The backend is the main risk area, especially route handlers and request/data paths.
- The frontend uses fewer `any`s, but it relies heavily on type assertions, which suggests coercing values into expected shapes rather than proving them safely.
- Test files contribute a large share of unsafe typing, which weakens confidence during refactors.
- The shared package is already in strong shape and is not the main opportunity area.

### 4. Ranked findings

1. High: `api/` contains `853` of `1,294` violations and dominates both `any` and non-null assertions.
2. High: `api/src/routes/weeks.ts` is the worst production file and likely contains fragile optional-data assumptions.
3. Medium-high: test suites contain many unsafe assertions, reducing the trustworthiness of automated validation.
4. Medium: `web/` depends heavily on `as` assertions, which points to missing type-safe derivation or validation.
5. Low: `shared/` is effectively clean and should not be the first target for type-safety improvement.

---

## Category 2: Bundle Size

### 1. How it was measured

- Built the production frontend for `web/`.
- Recorded total production asset sizes, chunk counts, and largest chunk.
- Generated and inspected the bundle treemap at `web/dist/stats.html`.
- Reviewed built output and treemap contributors to identify heavy dependencies.
- Compared `web/package.json` dependencies against source imports to identify likely unused packages.

### 2. Baseline numbers

| Metric | Baseline |
|---|---:|
| Total production JS | 2,250.45 KB |
| Total production CSS | 66.51 KB |
| Total bundle size | 2,316.96 KB |
| Number of JS chunks | 261 |
| Number of CSS chunks | 1 |
| Total chunks | 262 |
| Largest chunk | `assets/index-C2vAyoQ1.js` - `2,073.70 KB` |
| Largest chunk gzip | 589.49 KB |

Top 3 largest dependencies:

1. `emoji-picker-react` - `409.19 KB`
2. `highlight.js` - `387.01 KB`
3. `yjs` - `271.29 KB`

Unused dependency identified:

- `@tanstack/query-sync-storage-persister`

### 3. Weaknesses and opportunities

- The main app chunk is extremely large relative to the rest of the build.
- Heavy editor/collaboration libraries dominate the bundle.
- Code splitting exists, but it is not protecting the initial load enough.
- Devtools are imported in production code.
- Some dynamic imports appear ineffective because the same modules are also statically imported elsewhere.

### 4. Ranked findings

1. High: the main chunk is oversized at `2,073.70 KB`, which is the clearest bundle problem.
2. High: `emoji-picker-react`, `highlight.js`, and `yjs` are the biggest dependency drivers.
3. Medium-high: current code-splitting does not materially reduce first-load cost.
4. Medium: production ships React Query Devtools code unnecessarily.
5. Medium: a likely unused dependency can be removed for easy cleanup.

---

## Category 3: API Response Time

### 1. How it was measured

- Selected 5 important endpoints from real user flows:
  - `GET /api/dashboard/my-week`
  - `GET /api/documents/:id`
  - `GET /api/issues`
  - `GET /api/team/grid?sprint_count=8`
  - `GET /api/search/mentions?q=pro`
- Benchmarked authenticated requests at concurrency `10`, `25`, and `50`.
- Recorded `P50`, `P95`, and `P99`.
- Used the `10 concurrency` snapshot as the single baseline row for the deliverable table because it produced stable, uncontaminated runs with 0 non-2xx responses while still exercising concurrent authenticated traffic. Higher-concurrency runs were also collected during audit, but c25/c50 showed more environmental noise from shared-session lock contention and local machine variability.

### 2. Baseline numbers

Benchmarked at concurrency `10` with 500 requests per endpoint, 0 non-2xx across the run. Bench script: `tools/cat3-bench-c10.mjs`.

| Endpoint | P50 | P95 | P99 |
|---|---:|---:|---:|
| `GET /api/dashboard/my-week` | 229.9 ms | 413.9 ms | 1068.7 ms |
| `GET /api/documents/:id` | 141.3 ms | 174.0 ms | 190.3 ms |
| `GET /api/issues` | 383.8 ms | 771.5 ms | 940.9 ms |
| `GET /api/team/grid?sprint_count=8` | 299.6 ms | 436.8 ms | 586.0 ms |
| `GET /api/search/mentions?q=pro` | 267.6 ms | 397.6 ms | 467.1 ms |

### 3. Weaknesses and opportunities

- `issues` has the worst `P95` (772 ms) and is the sharpest scalability risk — the issue-list query degrades significantly under concurrent load.
- `my-week` has the worst `P99` (1069 ms) and runs 7 sequential queries per request, making it the most sensitive endpoint to per-request lock contention and any per-query overhead.
- `team/grid` has the worst `P50` (300 ms) — a consistently high baseline reflecting its heavy multi-join structure and the heaviest single query of the five flows (3.35 ms, per Category 4).
- `search/mentions` shows elevated tail latency at `P95` (398 ms) for a search-assist interaction that users expect to feel instant.
- `documents/:id` is the healthiest endpoint (`P95` 174 ms) and is not a primary optimization target.

### 4. Ranked findings

1. **High:** `GET /api/issues` has the worst `P95` (772 ms) and is the largest scalability risk — the issue-list query degrades sharply under concurrent load even though the issues table itself is stable in size.
2. **High:** `GET /api/dashboard/my-week` has the worst `P99` (1069 ms) and runs 7 sequential queries per request — the endpoint most sensitive to per-request lock contention and any per-query overhead added by middleware.
3. **High:** `GET /api/team/grid?sprint_count=8` has the worst `P50` (300 ms) — a persistently high baseline indicating constant query pressure — and also runs the heaviest single query of the five flows (3.35 ms, see Category 4).
4. **Medium:** `GET /api/search/mentions?q=pro` shows elevated tail latency at `P95` (398 ms) for an interaction users expect to feel instant.
5. **Low:** `GET /api/documents/:id` is the healthiest endpoint at `P95` 174 ms and is not a first-order optimization target.

---

## Category 4: Database Efficiency

### 1. How it was measured

Two complementary approaches were combined:

**Flow-based query analysis:**
- Estimated route-level query counts by reading the relevant route handlers for 6 user flows.
- Ran `EXPLAIN ANALYZE` on representative queries from each flow.
- Examined existing PostgreSQL indexes on `documents`, `document_associations`, `users`, `workspace_memberships`, and `workspaces`.
- Checked for N+1 patterns and index gaps across:
  - Load main page (`GET /api/dashboard/my-week`)
  - My work dashboard (`GET /api/dashboard/my-work`)
  - View a document (`GET /api/documents/:id`)
  - List issues (`GET /api/issues`)
  - Load sprint board (`GET /api/team/grid`)
  - Search content (`GET /api/search/mentions`)

**Index and middleware analysis:**
- Queried `pg_indexes` to enumerate all 83 indexes across the schema.
- Examined the 13 indexes on the `documents` table in detail.
- Reviewed `api/src/middleware/visibility.ts` source to identify the `isWorkspaceAdmin()` pattern.

### 2. Baseline numbers

**Per-flow query counts:**

`EXPLAIN ANALYZE` execution times reported as the median of 5 runs. Script: `api/src/db/scripts/cat4-explain.mjs`.

| User Flow | Total Queries | Slowest Query (ms) | N+1 Detected |
|---|---:|---:|---|
| Load main page | 7 | 1.40 ms | No (see finding #1) |
| My work dashboard | 5 | 6.83 ms | No (see finding #1) |
| View a document | 2 | 0.08 ms | No |
| List issues | 3 | 2.95 ms | No |
| Load sprint board | 5 | 3.35 ms | No |
| Search content | 3 | 2.00 ms | No |

**Documents table indexes (13 total, 83 total in database):**

| Index | Definition |
|---|---|
| `idx_documents_active` | `(workspace_id, document_type) WHERE archived_at IS NULL AND deleted_at IS NULL` |
| `idx_documents_workspace_id` | `(workspace_id)` |
| `idx_documents_document_type` | `(document_type)` |
| `idx_documents_properties` | `GIN (properties)` — JSONB |
| `idx_documents_person_user_id` | `((properties ->> 'user_id')) WHERE document_type = 'person'` |

### 3. Weaknesses and opportunities

- `my-week` is not dominated by one slow SQL statement — it is a sequential-query composition problem where 7 queries run back-to-back per request.
- The sprint board (`team/grid`) contains the heaviest single query at 3.35 ms — its `weekly_plan`/`weekly_retro` filter does `(properties->>'week_number')::int BETWEEN ...` with no functional index, forcing a row-by-row evaluation across all weekly docs in the workspace.
- `isWorkspaceAdmin()` in `api/src/middleware/visibility.ts` runs `SELECT role FROM workspace_memberships WHERE workspace_id=$1 AND user_id=$2` on **every single protected API request** with no caching. This adds an uncounted DB round-trip to every flow above — the true query counts are each one higher than the table shows.
- JSONB-expression-heavy filters on sprint and weekly planning queries force broader scans than necessary. There are no functional indexes on extracted JSONB fields in those flows (only `idx_documents_person_user_id` exists as a precedent for this pattern). This is the dominant source of single-query cost in the slowest flows.
- `documents.title ILIKE 'pro%'` (search/mentions) runs at 2.00 ms — moderate, but a candidate for a trigram (`pg_trgm`) or full-text index if usage scales.

### 4. Ranked findings

1. **High:** `isWorkspaceAdmin()` fires an uncached `SELECT` against `workspace_memberships` on every protected request. This is an implicit N+1 that adds a DB round-trip to every authenticated API call, compounding all latency numbers in Category 3. Source: `api/src/middleware/visibility.ts`. Fix: per-request memoization or a short-TTL in-memory cache keyed on `(workspace_id, user_id)`.
2. **High:** Missing functional indexes on JSONB-extracted fields in sprint/weekly-plan and issue queries cause unnecessary full filters. `team/grid`'s `(properties->>'week_number')::int` filter is the heaviest single query (3.35 ms) and would be served by an index analogous to the existing `idx_documents_person_user_id`.
3. **High:** The main page (`my-week`) performs 7 sequential queries per load, which compounds API latency despite each individual query being modest. Parallelising independent queries with `Promise.all` would reduce wall-clock time significantly.
4. **Medium:** `GET /api/issues` degrades sharply under concurrency (P95 827 ms in Category 3) even though its individual query plan is healthy — the cost is in the route's full request path, not the SQL itself. Reducing redundant queries (per finding #1) and parallelising remaining ones will help.
5. **Low:** No classic N+1 was detected in the five audited flows themselves — batching patterns are already helping in key places. The `isWorkspaceAdmin()` issue is a middleware-level concern, not a per-row loop.

---

## Category 5: Test Coverage / Quality

### 1. How it was measured

- Counted test cases across three suites: API Vitest, Web Vitest, and Playwright E2E.
- **API Vitest (`pnpm test`):** Ran the backend Vitest suite covering route handlers, service logic, authentication behavior, document operations, issue flows, and database-backed helpers. Recorded pass/fail counts and runtime, then reviewed failures to distinguish product/test regressions from local environment setup issues.
- **Web Vitest:** Ran `npx vitest run` inside `web/`. Recorded pass/fail per file and captured specific failing test names.
- **Playwright E2E:** Counted Playwright spec files and defined tests from the `e2e/` directory to establish the E2E baseline inventory, then completed a final full-suite Playwright run to verify the submission state end to end.
- Coverage was measured using `@vitest/coverage-v8` (installed and aligned to vitest `4.1.6`) with `pnpm test:coverage` and the credentialed `DATABASE_URL`. Provider: v8. Reporters: text and HTML.

### 2. Baseline numbers

| Metric | Baseline |
|---|---|
| Total tests defined | 1,484 |
| API Vitest: pass / fail | 451 / 0 |
| Web Vitest: pass / fail | 138 / 13 |
| E2E tests defined | 882 |
| API suite runtime (normal) | ~144–186 s |
| API suite runtime (with coverage) | 275.13 s |
| Web suite runtime | 65.74 s |
| Statements covered | 40.34% (3,288 / 8,150) |
| Branches covered | 33.44% (1,457 / 4,357) |
| Functions covered | 40.90% (243 / 594) |
| Lines covered | 40.52% (3,199 / 7,893) |

Breakdown by suite:

- API Vitest tests defined: `451` across `28` test files — all pass when run with a credentialed `DATABASE_URL`
- Web Vitest tests defined: `151` — `138 passed`, `13 failed` across `3` failing files
- Playwright E2E tests defined: `882` in `71` spec files — tracked as the E2E baseline inventory for this audit section
- Final submission verification: the full Playwright E2E suite passed with `0` failures, and the submission does not rely on skipped tests as a pass condition


Web Vitest failing tests (3 files, 13 failures total):

| File | Failures | Root Cause |
|---|---:|---|
| `src/hooks/useSessionTimeout.test.ts` | 1 | Timer assertion: "does NOT call onTimeout if dismissed before 0" |
| `src/lib/document-tabs.test.ts` | 9 | Tab logic for project/program/sprint: `getTabsForDocumentType`, `documentTypeHasTabs`, tab ID validation, `resolveTabLabels` |
| `src/components/editor/DetailsExtension.test.ts` | 3 | ProseMirror schema mismatch: `'block+'` expected, got `'detailsSummary detailsContent'`; `SyntaxError: No node type or group 'detailsSummary' found` |

API coverage by file (selected routes):

| File | Statements | Branches | Functions | Lines |
|---|---:|---:|---:|---:|
| `src/routes/dashboard.ts` | 1.98% | 0% | 0% | 2.04% |
| `src/routes/team.ts` | 8.70% | 2.09% | 6.66% | 9.05% |
| `src/routes/weekly-plans.ts` | 4.80% | 0% | 0% | 5.09% |
| `src/collaboration/index.ts` | 8.53% | 2.42% | 6.52% | 8.83% |
| `src/routes/weeks.ts` | 60.10% | 50.96% | 71.42% | 60.22% |
| `src/routes/documents.ts` | 59.69% | 54.85% | 55.55% | 58.80% |
| `src/routes/issues.ts` | 59.86% | 58.97% | 77.27% | 59.04% |
| `src/routes/auth.ts` | 83.33% | 69.56% | 100% | 83.16% |
| `src/routes/search.ts` | 84.21% | 80% | 100% | 84.21% |

### 3. Weaknesses and opportunities

- Overall statement coverage is 40.34% — under half the codebase is exercised by the test suite.
- The two slowest API endpoints from Category 3 (`dashboard.ts` at `my-week`, `team.ts` at `team/grid`) have the lowest coverage in the entire codebase at 1.98% and 8.70% respectively. This means the code most in need of optimization is also the least validated.
- `collaboration/index.ts` has 8.53% coverage despite being a core real-time feature. WebSocket collaboration paths are effectively untested.
- The web suite has 13 real failures in tab logic and the DetailsExtension ProseMirror schema — both production-relevant areas.
- The DetailsExtension failures indicate a schema regression: the extension's node spec no longer matches test expectations, meaning the extension and its tests drifted without being caught.
- The API suite silently appears broken without a credentialed `DATABASE_URL`, and this requirement is undocumented.
- The E2E suite is large (882 tests, 71 files), so final submission verification depended on a full Playwright pass after the Category 5 test additions and flaky-test cleanup work were complete.

### 4. Ranked findings

1. **High:** The 9 failures in `src/lib/document-tabs.test.ts` cover tab resolution logic for project, program, and sprint documents — core navigation that affects all document types using the tab system.
2. **High:** `dashboard.ts` and `team.ts` — the two endpoints with the worst measured latency (Category 3) — have statement coverage of 1.98% and 8.70%. The routes most needing safe optimization are the least protected by tests.
3. **High:** The 3 DetailsExtension failures expose a ProseMirror schema regression. The `detailsSummary`/`detailsContent` node types are not registered in the test environment, meaning the extension's schema diverged from the test setup without detection.
4. **Medium-high:** Overall statement coverage is 40.34% and branch coverage is 33.44%, leaving the majority of the API codebase unvalidated. `collaboration/index.ts` at 8.53% is a particular gap for a real-time feature.
5. **Medium:** The API test suite silently appears broken when run without a credentialed `DATABASE_URL`. The credential requirement is undocumented, creating a false picture of test health for any contributor who runs `pnpm test` directly.

---

## Category 6: Runtime Errors

### 1. How it was measured

Two complementary approaches were combined:

**Browser runtime testing (DevTools, Chrome):**
- Normal navigation across all major pages (`/my-week`, `/docs`, `/issues`, a seeded wiki document) with Console tab open
- Offline simulation via DevTools Network → Offline; tested navigation, editing, and document opening
- Input resilience: pasted `<script>alert('xss')</script>` into a title field; held a key for 5 seconds in the editor body
- Network throttling to 3G; navigated to the issues list
- Captured all console errors, unhandled rejections, and failed network requests at each step

**Code-level analysis:**
- Reviewed error boundary placement in `web/src/main.tsx`
- Traced the `isWorkspaceAdmin()` middleware path in `api/src/middleware/visibility.ts`
- Identified setup and CAIA service failure paths in route handlers
- Reviewed `PlanQualityBanner` component polling behavior

### 2. Baseline numbers

| Metric | Baseline |
|---|---|
| Console errors during normal navigation | 0 |
| Unhandled promise rejections observed | 0 |
| Console errors when offline (per navigation) | Multiple (`ERR_INTERNET_DISCONNECTED`) |
| Network disconnect recovery | Auto-reconnects — no refresh required |
| Visible offline indicator shown to user | No |
| Missing error boundaries | 2 locations |
| Silent failures identified | 3 |

Normal navigation test results:

| Flow | Result | Console Errors |
|---|---|---:|
| Normal navigation (all pages) | Pass | 0 |
| Offline — typing in editor | Pass (IndexedDB local buffer) | 0 |
| Offline — page navigation | Degraded (expected) | Multiple per navigation |
| Network recovery | Auto-reconnects | 0 after reconnect |
| XSS input in title field | Pass — escaped, no execution | 0 |
| Large input (5s key hold) | Pass — no crash | 0 |
| 3G throttling — issues list | Pass — 3–5s, shows Loading… | 0 |

Missing error boundaries (source: `web/src/main.tsx`):

1. Public auth/setup route tree — unprotected; a render failure here white-screens the route
2. Provider stack above `AppLayout` — failures above the layout boundary are not caught

Silent failures identified:

1. `PlanQualityBanner` calls `GET /api/ai/status` and `GET /api/documents/{id}` on every page navigation via `quietGet`. When offline, these log `ERR_INTERNET_DISCONNECTED` to the console on every navigation with no user-visible feedback and no suppression logic.
2. Setup status fetch failure falls back silently to the login page with a console-only error — no user-facing message.
3. CAIA/PIV availability failure is hidden from the user entirely — the feature degrades silently.

Additionally, `POST /api/ai/analyze-plan` returns `403 Forbidden` when authenticated (likely a missing API key or external service not configured in the local environment). No error is surfaced to the user — the AI plan analysis feature silently fails.

### 3. Weaknesses and opportunities

- Normal usage is clean: zero console errors across all pages and flows in the standard navigation path.
- The offline story is split: the editor correctly buffers writes locally via IndexedDB and WebSocket auto-reconnects without a page refresh — this is a strong resilience positive. However, there is no visible indicator to the user that the network is down, and `PlanQualityBanner` multiplies console errors with every navigation while offline.
- Two locations in `web/src/main.tsx` lack error boundaries. Public/auth routes and the provider stack above `AppLayout` can still white-screen the user on an unexpected render failure.
- Three failure paths degrade silently: the setup status fetch, the CAIA service check, and the AI plan analysis endpoint. None surfaces actionable feedback to the user.

### 4. Ranked findings

1. **High:** Public auth/setup routes and the provider stack above `AppLayout` in `web/src/main.tsx` are not wrapped in error boundaries. A render failure in either location will white-screen the user with no recovery path.
2. **Medium:** There is no visible offline indicator. When the network drops, the app continues to render normally — users have no way to know their edits are not syncing while the WebSocket silently retries.
3. **Medium:** `PlanQualityBanner` fires `GET /api/ai/status` and `GET /api/documents/{id}` on every page navigation regardless of network state. When offline, this generates unbounded `ERR_INTERNET_DISCONNECTED` console errors — one set per navigation — with no suppression or guard.
4. **Medium:** Setup status fetch failure and CAIA availability failure both degrade silently to console-only output. Neither surfaces user-facing guidance.
5. **Low:** `POST /api/ai/analyze-plan` returns `403 Forbidden` in the current environment. The AI analysis feature silently fails with no feedback to the user. This is likely a missing external service credential rather than a code bug, but the silent failure mode is still a UX gap.

---

## Category 7: Accessibility

### 1. How it was measured

Three complementary methods were used:

**Lighthouse per page:**
- Ran `lighthouse` (v12) programmatically via Node.js against all 6 major pages with session cookies passed via `extraHeaders`
- Category: `accessibility` only; form factor: desktop
- Pages audited: `/login`, `/my-week`, `/docs`, `/issues`, `/programs`, `/projects`

**Automated axe scan:**
- Ran `@axe-core/playwright` (v4.11) against all 6 pages after authenticated login
- Tags: `wcag2a`, `wcag2aa`, `wcag21aa`, `section508`
- Violations categorised by impact: Critical, Serious, Moderate, Minor

**Keyboard navigation:**
- Manual test: Tab, Enter, Escape, and arrow keys across sidebar, content area, and interactive elements on `/my-week` and `/issues`
- Verified: focus ring visibility, tab order logic, Enter activation, absence of keyboard traps


### 2. Baseline numbers

Lighthouse scores per page:

| Page | Score |
|---|---:|
| `/login` | 100 / 100 |
| `/my-week` | 96 / 100 |
| `/docs` | 100 / 100 |
| `/issues` | 100 / 100 |
| `/programs` | 100 / 100 |
| `/projects` | 96 / 100 |

Deliverable metrics:

| Metric | Baseline |
|---|---|
| Lighthouse accessibility score (per page) | See table above |
| Total Critical violations | 0 |
| Total Serious violations | 2 (both `color-contrast`) |
| Total Moderate violations | 0 |
| Total Minor violations | 0 |
| Keyboard navigation completeness | Full |
| Color contrast failures (elements) | 27 across 2 pages |
| Missing ARIA labels or roles | 0 |

axe violation breakdown by page:

| Page | Critical | Serious | Moderate | Minor | Contrast Elements |
|---|---:|---:|---:|---:|---:|
| `/login` | 0 | 0 | 0 | 0 | 0 |
| `/my-week` | 0 | 1 | 0 | 0 | 15 |
| `/docs` | 0 | 0 | 0 | 0 | 0 |
| `/issues` | 0 | 0 | 0 | 0 | 0 |
| `/programs` | 0 | 0 | 0 | 0 | 0 |
| `/projects` | 0 | 1 | 0 | 0 | 12 |

Color contrast failures — specific elements:

| Page | Element | Foreground | Background | Actual Ratio | Required |
|---|---|---|---|---:|---:|
| `/my-week` | Sprint badge (`bg-accent/20 text-accent`) | `#005ea2` | `#0a1d2b` | 2.55 : 1 | 4.5 : 1 |
| `/my-week` | Muted timestamp numbers (`text-muted/50`) | `#4c4c4c` | `#0d0d0d` | 2.26 : 1 | 4.5 : 1 |
| `/projects` | Filter count badge (`bg-muted/30 text-muted`) | `#8a8a8a` | `#333333` | 3.65 : 1 | 4.5 : 1 |
| `/projects` | Sprint badge (`bg-accent/20 text-accent`) | `#005ea2` | `#0a1d2b` | 2.55 : 1 | 4.5 : 1 |

The `bg-accent/20 text-accent` combination appears on both `/my-week` and `/projects` — it is a single shared Tailwind class pattern and requires one fix to resolve violations on both pages.

Keyboard navigation findings:
- Issue rows are reachable by Tab and interactive elements respond to Enter
- Focus ring is visible on interactive elements
- No keyboard traps detected

Screen reader findings (NVDA on Windows, Chrome):

| Test | Result |
|---|---|
| Login page — form fields announced | Pass — all fields read aloud |
| My Week — heading navigation (`H`) | Pass — headings: "Assigned Projects", "Weekly Plan", "Weekly Retro", "Daily Updates" |
| My Week — landmark navigation (`D`) | Pass — landmarks present and navigable |
| Issues list — Tab to rows | Pass — all issue rows reachable |
| Issues list — dynamic content on open | Pass — NVDA announces when issue opens |
| Editor — entry announced | Pass — editor area announced on focus |
| Editor — typed text read back | Pass — NVDA reads back typed characters |

### 3. Weaknesses and opportunities

- The `bg-accent/20 text-accent` Tailwind combination is the primary contrast problem. It appears in sprint badges on both `/my-week` and `/projects` at 2.55:1 — well below the WCAG 2.1 AA threshold of 4.5:1. Fixing the accent colour pair in the design token resolves both pages simultaneously.
- The `text-muted/50` class used for timestamp numbering on `/my-week` produces a 2.26:1 ratio — the lowest measured. This element is small (11px) and low-weight, making it the hardest to read for users with low vision.
- Four pages score 100/100 on Lighthouse, and no Critical violations, ARIA violations, or missing labels were found anywhere. The application is in strong accessibility shape outside of the contrast issues.
- Screen reader testing with NVDA confirmed that the application is navigable: form fields on the login page are correctly labeled, heading structure on `/my-week` is logical ("Assigned Projects", "Weekly Plan", "Weekly Retro", "Daily Updates"), landmarks are reachable, issue rows are Tab-accessible with dynamic announcements on open, and the TipTap/Yjs editor reads back typed content. No screen reader failures were found.

### 4. Ranked findings

1. **Serious:** `bg-accent/20 text-accent` sprint badge fails WCAG 2.1 AA contrast at 2.55:1 on both `/my-week` and `/projects` (27 total failing elements across both pages). Single root cause; one design token fix resolves all instances.
2. **Serious:** `text-muted/50` small timestamp text on `/my-week` fails at 2.26:1 — the worst measured ratio. Users with low vision cannot reliably read sprint/week numbering in the checklist area.
3. **Informational:** Four of six pages score 100/100 Lighthouse accessibility. No Critical violations, no ARIA misuse, no missing button labels, and no missing image alt text were found across any audited page.
4. **Informational:** NVDA screen reader testing passed across all tested flows — login form fields, page headings, landmarks, issue list navigation, dynamic content announcements, and editor text read-back all function correctly.
5. **Informational:** Keyboard navigation confirmed functional — interactive elements are reachable by Tab, focus rings are visible, and no keyboard traps were detected.

---

## Category 8: Security

### 1. How it was measured

- Ran the committed security probe against a seeded local instance with:
  - `pnpm security:audit`
  - `pnpm security:audit:fresh` as the single-command fresh-instance reviewer path
- The probe actively tested the four required attack surfaces:
  - authentication and session handling
  - WebSocket message validation
  - input sanitization
  - dependency vulnerabilities via `pnpm audit --json`
- Automated manual-review checks were also captured for:
  - CORS
  - CSP
  - rate-limiting headers / burst behavior
  - verbose error leakage
- The full structured baseline, probe output, and detailed findings are documented in [cat8-security-audit.md](cat8-security-audit.md).

### 2. Baseline numbers

| Metric | Baseline |
|---|---|
| Security probe tool | Runnable: **Yes** |
| Auth/session vulnerabilities found | **0 at FAIL/WARN** - all 8 AUTH checks passed |
| WebSocket validation failures | **1** (`WS-004`) |
| Input sanitization failures | **2** (`INPUT-001`, `INPUT-004`) |
| High/Critical dependency CVEs | **10** |
| CORS misconfiguration | No |
| CSP misconfiguration | Yes - `unsafe-inline` present |
| Secrets exposure risk | No committed-secret or client-bundle exposure found |
| Rate limiting absent | No - rate limiting present |
| Verbose error leakage | Yes - `HDR-004` FAIL |

Probe run metadata:

| Field | Value |
|---|---|
| Command | `pnpm security:audit` |
| Fresh reviewer command | `pnpm security:audit:fresh` |
| API URL | `http://localhost:3000` |
| Web URL | `http://localhost:5173` |
| Run ID | `probe-20260522-FELM` |

### 3. Weaknesses and opportunities

- The biggest verified application-layer security gaps were:
  - verbose error leakage (`HDR-004`)
  - stored/reflected XSS via document title (`INPUT-001`, `INPUT-004`)
  - collaboration WebSocket crash resilience (`WS-004`)
- Dependency risk is elevated numerically (10 high/critical CVEs), but those findings need to be interpreted separately from directly reachable request-surface flaws.
- CSP is present, but `unsafe-inline` still broadens the XSS blast radius.
- Session handling, CSRF enforcement, invalid-session rejection, and admin-route privilege checks were strong in the baseline.

### 4. Ranked findings

1. **High:** `HDR-004` verbose error leakage exposed stack/path details in malformed-request flows.
2. **High:** `INPUT-001` and `INPUT-004` showed the same XSS root cause from unsanitized document titles persisting into search/API output.
3. **Medium-high:** `WS-004` showed authenticated malformed collaboration payloads could crash the API process.
4. **Medium:** `HDR-002` CSP still permits `unsafe-inline`, increasing exposure if an XSS sink appears elsewhere.
5. **Medium:** 10 high/critical dependency CVEs remain and require separate dependency-hygiene remediation even where direct exploitability is limited.

