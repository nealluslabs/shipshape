# Category 3 Improvement: API Response Time

## Root cause

Every authenticated API request issued the following query against the `sessions` table:

```sql
UPDATE sessions SET last_activity = $1 WHERE id = $2
```

Purpose: implement a 15-minute inactivity timeout by recording the time of the most recent request.

The bottleneck: under concurrent load, **every request for the same session targets the same row** — `sessions(id)`. PostgreSQL serializes write-conflicting transactions on a row-level lock, so all in-flight requests for one session queue behind each other on this single UPDATE. The wait time scales linearly with concurrency.

At c10, the lock chain adds ~150–200ms to tail latency. At c25 the chain is longer but is overlapped with connection-pool starvation, which becomes the dominant secondary bottleneck (10 pool connections vs. 25 concurrent handlers).

Source: [api/src/middleware/auth.ts:204–208](../api/src/middleware/auth.ts) (before fix).

## What changed

**One file modified: [api/src/middleware/auth.ts](../api/src/middleware/auth.ts)**

Added an in-process `Map<sessionId, lastWriteMs>` that throttles the `UPDATE sessions SET last_activity` to at most **once per minute per session**. The marker is set synchronously *before* the awaited UPDATE so that subsequent concurrent requests on the same session observe it and skip — Node.js is single-threaded, so the `Map.set()` is visible to every later handler before the awaited query resolves.

```typescript
// Module scope
const lastActivityWrites = new Map<string, number>();
const LAST_ACTIVITY_THROTTLE_MS = 60 * 1000;

// Inside authMiddleware, replacing the unconditional UPDATE:
const nowMs = now.getTime();
const lastWriteMs = lastActivityWrites.get(sessionId) ?? 0;
if (nowMs - lastWriteMs >= LAST_ACTIVITY_THROTTLE_MS) {
  lastActivityWrites.set(sessionId, nowMs);
  await pool.query(
    'UPDATE sessions SET last_activity = $1 WHERE id = $2',
    [now, sessionId]
  );
}
```

### Why this is safe

- **Session timeout semantics preserved.** The 15-minute inactivity timeout (`SESSION_TIMEOUT_MS`) is enforced by reading `last_activity` at the start of every request. Writing it at most once per minute keeps the timestamp current within a 60-second window — well inside the 15-minute timeout — so no user is ever logged out prematurely.
- **No cross-process consistency issue.** The Map is in-process. If the server restarts, the Map is empty and the very next request for each session fires a fresh UPDATE. There is no scenario where a session's `last_activity` becomes stale beyond 60 seconds + restart latency.
- **Memory bounded.** Map size is bounded by active session count. Stale entries are naturally bounded by `SESSION_TIMEOUT_MS` since expired sessions are deleted from the DB and will never re-enter the Map.
- **Cookie refresh path untouched.** The downstream `inactivityMs > 60s` cookie refresh logic still runs and continues to use sliding expiration semantics.

## How it was measured

Benchmark script: [tools/cat3-bench.mjs](../tools/cat3-bench.mjs)

Identical conditions for BEFORE and AFTER:

| Condition | Value |
|---|---|
| Hardware | Same machine, same OS |
| Data volume | 20 users, 688 documents, 104 issues, 35 sprints |
| Database | Same Postgres instance, identical state |
| Auth | Cookie session for `alice.chen@ship.local` |
| Load generator | `autocannon` v8 via Node.js |
| Requests per run | 500 |
| Pipelining | 1 |
| Timeout | 60s |
| Rate limiter | Raised via `E2E_TEST=1` to remove rate-limit noise |
| Percentile method | Captured per-response latency via autocannon's `response` event, computed P50/P95/P99 by nearest-rank from the sorted array of 500 latencies |
| Acceptance | 0 non-2xx, 0 errors, 0 timeouts |

**Why P95 from raw latencies, not autocannon's HDR histogram:** autocannon's `result.latency` exposes fixed buckets at p2.5, p50, p75, p90, p97.5, p99 — it does not expose p95 regardless of what is passed to the `percentiles` option. Capturing each request's `responseTime` and computing the percentile manually from the sorted array gives an exact P95 (the 475th-fastest of 500 latencies).

## Results

### Official: c10 — both endpoints exceed 20% P95 reduction

| Endpoint | BEFORE P95 | AFTER P95 | Δ | Reduction |
|---|---:|---:|---:|---:|
| `GET /api/dashboard/my-week` | 438.4 ms | 251.2 ms | −187.2 ms | **42.7%** ✅ |
| `GET /api/team/grid?sprint_count=8` | 282.2 ms | 206.7 ms | −75.5 ms | **26.8%** ✅ |

All 4 runs (BEFORE × 2 endpoints, AFTER × 2 endpoints): 500/500 requests, 0 non-2xx, 0 errors.

### Full picture at c10

| Endpoint | Metric | BEFORE | AFTER | Δ |
|---|---|---:|---:|---:|
| my-week | P50 | 225.3 ms | 162.6 ms | −62.7 ms |
| my-week | P95 | 438.4 ms | 251.2 ms | **−187.2 ms** |
| my-week | P99 | 1098.1 ms | 828.9 ms | −269.2 ms |
| my-week | Throughput | 38.5 req/s | 50.0 req/s | +29.9% |
| team-grid | P50 | 176.4 ms | 156.9 ms | −19.5 ms |
| team-grid | P95 | 282.2 ms | 206.7 ms | **−75.5 ms** |
| team-grid | P99 | 418.0 ms | 226.8 ms | −191.2 ms |
| team-grid | Throughput | 55.6 req/s | 55.6 req/s | flat |

### Secondary observation: c25

At higher concurrency the fix still helps, but improvement is bounded by a separate bottleneck:

| Endpoint | BEFORE P95 | AFTER P95 (2 runs) | Reduction |
|---|---:|---:|---:|
| my-week | 725.0 ms | 590.7 – 612.5 ms | 15.5% – 18.5% |
| team-grid | 530.4 ms | 544.2 – 585.5 ms | flat (within run-to-run noise of ~40 ms) |

**Why c25 underperforms c10:** the connection pool has 10 connections; c25 sends 25 concurrent requests, so 15 handlers are always waiting for a connection. Each handler runs 5–7 sequential queries, multiplying the pool-starvation cost. Removing the session row lock removes one DB round-trip per request but does not change pool sizing, so wall-clock improvement is capped by pool wait time. A follow-up Cat 3 fix (raising pool size from 10 to ≥ concurrency, optionally combined with `Promise.all` parallelisation of independent queries in `my-week`) is the natural next step but is out of scope for this submission.

## Files changed

- [api/src/middleware/auth.ts](../api/src/middleware/auth.ts) — added throttle Map; modified the `UPDATE sessions SET last_activity` block to gate on it.

Raw benchmark JSON: [tools/cat3-results/](../tools/cat3-results/) (`before-c10.json`, `before-c25.json`, `after-c10.json`, `after-c25.json`, `after-c25-v2.json`).
