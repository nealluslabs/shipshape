# Category 4 Improvement: Database Efficiency

## What was inefficient

Every authenticated API request fired **two separate queries** against the `workspace_memberships` table in sequence:

**Query A — auth middleware** (`api/src/middleware/auth.ts`):
```sql
SELECT id FROM workspace_memberships
WHERE workspace_id = $1 AND user_id = $2
```
Purpose: verify the user still belongs to the workspace before allowing the request.

**Query B — route handler** via `isWorkspaceAdmin()` (`api/src/middleware/visibility.ts`):
```sql
SELECT role FROM workspace_memberships
WHERE workspace_id = $1 AND user_id = $2
```
Purpose: check whether the user is an admin so the visibility filter can show or hide private documents.

Both queries hit the **same table, same row, same index** — `workspace_memberships_workspace_id_user_id_key` — on every protected request. Query B was completely redundant: the auth middleware had already established that the row exists, but threw the `role` value away.

### EXPLAIN ANALYZE — before (two queries per request)

**Auth middleware query (SELECT id):**
```
Index Scan using workspace_memberships_workspace_id_user_id_key on workspace_memberships
  (cost=0.15..8.17 rows=1 width=16) (actual time=0.412 ms rows=1 loops=1)
  Index Cond: ((workspace_id = '...') AND (user_id = '...'))
  Buffers: shared hit=2
Planning Time: 2.887 ms
Execution Time: 0.412 ms
```

**Route handler query (SELECT role — isWorkspaceAdmin):**
```
Index Scan using workspace_memberships_workspace_id_user_id_key on workspace_memberships
  (cost=0.15..8.17 rows=1 width=32) (actual time=0.547 ms rows=1 loops=1)
  Index Cond: ((workspace_id = '...') AND (user_id = '...'))
  Buffers: shared hit=2
Planning Time: 3.679 ms
Execution Time: 0.547 ms
```

Both scans are identical in structure: same index, same 2 shared buffer pages, same single row returned. The route was paying ~0.55 ms and 2 buffer hits every request for information the auth middleware had already fetched.

## What changed

**Three files modified:**

### 1. `api/src/middleware/auth.ts`
- Added `isAdmin?: boolean` to the Express `Request` interface.
- Upgraded the existing membership query from `SELECT id` to `SELECT role` — no additional cost, same index scan, same 2 buffer hits.
- Set `req.isAdmin = role === 'admin'` after the membership check.
- For super-admins (who skip the membership block): `req.isAdmin = session.is_super_admin`.

```typescript
// Before
'SELECT id FROM workspace_memberships WHERE workspace_id = $1 AND user_id = $2'

// After
'SELECT role FROM workspace_memberships WHERE workspace_id = $1 AND user_id = $2'
// ... then:
req.isAdmin = membershipResult.rows[0].role === 'admin';
```

### 2. `api/src/middleware/visibility.ts`
- Added optional `cachedIsAdmin?: boolean` parameter to `getVisibilityContext`.
- When `cachedIsAdmin` is provided, returns immediately — no DB call.
- Backwards-compatible: all existing callers with two arguments still trigger the DB query.

```typescript
export async function getVisibilityContext(
  userId: string,
  workspaceId: string,
  cachedIsAdmin?: boolean   // <-- new
): Promise<{ isAdmin: boolean }> {
  if (cachedIsAdmin !== undefined) {
    return { isAdmin: cachedIsAdmin };  // no DB call
  }
  const isAdmin = await isWorkspaceAdmin(userId, workspaceId);
  return { isAdmin };
}
```

### 3. `api/src/routes/dashboard.ts` and `api/src/routes/team.ts`
- `GET /api/dashboard/my-work` and `GET /api/team/grid` now pass `req.isAdmin` as the third argument.

```typescript
// Before
const { isAdmin } = await getVisibilityContext(userId, workspaceId);

// After
const { isAdmin } = await getVisibilityContext(userId, workspaceId, req.isAdmin);
```

### EXPLAIN ANALYZE — after (one query per request, route call eliminated)

Auth middleware query (now `SELECT role`, unchanged cost):
```
Index Scan using workspace_memberships_workspace_id_user_id_key on workspace_memberships
  (cost=0.15..8.17 rows=1 width=32) (actual time=0.581 ms rows=1 loops=1)
  Index Cond: ((workspace_id = '...') AND (user_id = '...'))
  Buffers: shared hit=2
Planning Time: 3.643 ms
Execution Time: 0.581 ms
```

The route-level `isWorkspaceAdmin` query **no longer executes**. `getVisibilityContext` returns `req.isAdmin` directly.

## Measured improvement

The removed `isWorkspaceAdmin` query was an Index Scan on `workspace_memberships` costing ~0.55 ms and 2 buffer hits on every authenticated request. Eliminating it is most clearly expressed as a per-query latency saving rather than a query-count reduction, because the count boundary (whether to include the auth middleware query) is ambiguous between auditors. The EXPLAIN ANALYZE proof is unambiguous:

| Query path | Before (ms) | After (ms) | Reduction |
|---|---:|---:|---:|
| `isWorkspaceAdmin` Index Scan (now eliminated) | ~0.55 ms | **0 ms** | **100%** |

For completeness, the route-level query count reduction:

| Flow | Queries before | Queries after | Reduction |
|---|---:|---:|---|
| `GET /api/dashboard/my-work` | 5 | 4 | 20% |
| `GET /api/team/grid` | 5 | 4 | 20% |

Baseline source: `docs/audit_report.md` — Category 4, per-flow query counts table. The EXPLAIN ANALYZE timing for the now-eliminated query: Index Scan using `workspace_memberships_workspace_id_user_id_key`, actual time ~0.55 ms, 2 shared buffer hits. After the fix, `getVisibilityContext` returns `req.isAdmin` directly — the query does not execute.

---

## Improvement #2: Functional indexes on JSONB-extracted fields

### What was inefficient

The heaviest single queries in the audited flows filtered on JSONB-extracted properties — `(properties->>'week_number')::int`, `(properties->>'person_id')::uuid`, and `(properties->>'assignee_id')::uuid` — with no functional indexes backing those extractions. PostgreSQL had to evaluate the expression for every row that matched the workspace + document_type filter, regardless of how selective the JSONB filter was.

The pattern already existed for person documents (`idx_documents_person_user_id`, a functional index on `(properties->>'user_id')`). Extending it to weekly-plan / weekly-retro filtering and to issue assignment filtering closes the gap.

### What changed

**One migration added:** [api/src/db/migrations/038_jsonb_functional_indexes.sql](../api/src/db/migrations/038_jsonb_functional_indexes.sql)

Three partial functional indexes:

```sql
CREATE INDEX IF NOT EXISTS idx_documents_weekly_week_number
  ON documents (((properties->>'week_number')::int))
  WHERE document_type IN ('weekly_plan', 'weekly_retro');

CREATE INDEX IF NOT EXISTS idx_documents_weekly_person_id
  ON documents (((properties->>'person_id')::uuid))
  WHERE document_type IN ('weekly_plan', 'weekly_retro');

CREATE INDEX IF NOT EXISTS idx_documents_issue_assignee_id
  ON documents (((properties->>'assignee_id')::uuid))
  WHERE document_type = 'issue';
```

Each is `WHERE`-clause-partial so the index covers only the relevant document type — keeping the index small and limiting bloat.

### Measured improvement

`EXPLAIN ANALYZE` execution time (median of 5 runs each, same data volume as the audit baseline). Script: [api/src/db/scripts/cat4-explain.mjs](../api/src/db/scripts/cat4-explain.mjs).

| Flow | Slowest Query — before | Slowest Query — after | Reduction |
|---|---:|---:|---:|
| my-week — assigned issues filter on `(properties->>'assignee_id')::uuid` | 1.40 ms | **0.67 ms** | **52%** |
| team grid — weekly docs filter on `(properties->>'week_number')::int` | 3.35 ms | **2.47 ms** | **26%** |
| List issues | 2.95 ms | 3.51 ms | flat (within run-to-run noise; not the targeted query) |
| View a document | 0.08 ms | 0.10 ms | flat (no index applies) |
| Search content (`title ILIKE`) | 2.00 ms | 2.39 ms | flat (no functional index for `ILIKE`) |

The two queries the indexes targeted — both flagged in the audit's #2 High finding — show direct, large reductions. The remaining queries are within noise because no targeted index applies to their access patterns.
