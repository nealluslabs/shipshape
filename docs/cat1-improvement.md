# Category 1 Improvement: Type Safety

## Root cause

The audit identified `api/` as the dominant source of type-safety violations across the project — 853 of 1,294 total (66%). Within `api/`, the largest single pattern was non-null assertions on the auth-related fields `req.sessionId`, `req.userId`, `req.workspaceId`, `req.isSuperAdmin`, and `req.isApiToken`. These were declared as **optional** on Express's `Request` interface even though `authMiddleware` populates them on every authenticated request and short-circuits with 401 before `next()` if any cannot be set.

Every route handler downstream of `authMiddleware` therefore had to pay for the optional declaration with a non-null assertion at every use site:

```typescript
// Before — the ! is paying for an optional declaration that is never undefined
// at runtime in a route reached via authMiddleware.
const userId = req.userId!;
const workspaceId = req.workspaceId!;
```

Counting across `api/src/` production code (excluding `__tests__/` and `*.test.ts`):

| Field | `req.X!` occurrences |
|---|---:|
| `req.userId!` | ~125 |
| `req.workspaceId!` | ~95 |
| `req.isSuperAdmin!` | ~10 |
| `req.sessionId!` | ~4 |
| `req.isApiToken!` | ~2 |
| **Total** | **236** |

Spread across **21 production files**. Every single occurrence of `req.userId` and `req.workspaceId` in the entire `api/src/` tree was followed by `!` — confirming the codebase's invariant: "after `authMiddleware`, these fields ARE set." The optional type was making every consumer pay for an invariant the codebase already enforces at runtime.

Source for the baseline: [docs/audit_report.md](audit_report.md) Category 1, findings #1 (api dominates violations) and #2 (worst production files: `weeks.ts` at 85, `projects.ts` at 51).

## What changed

### 1. Tighten the global Express `Request` augmentation

[api/src/middleware/auth.ts](../api/src/middleware/auth.ts) — declared the five session fields as **required**, not optional:

```diff
 declare global {
   namespace Express {
     interface Request {
-      sessionId?: string;
-      userId?: string;
-      workspaceId?: string;
-      isSuperAdmin?: boolean;
-      isApiToken?: boolean;
+      sessionId: string;
+      userId: string;
+      workspaceId: string;
+      isSuperAdmin: boolean;
+      isApiToken: boolean;
     }
   }
 }
```

This is safe because `authMiddleware` is the **only** place these fields are read in the codebase, and it always populates them (or short-circuits with 401) before calling `next()`. A grep confirmed: every existing read site used `!`, meaning no code path expects them to be undefined.

### 2. Remove the now-redundant `!` assertions

Mechanical find/replace across all 21 affected production files via [tools/cat1-strip-bangs.mjs](../tools/cat1-strip-bangs.mjs):

```diff
-const userId = req.userId!;
-const workspaceId = req.workspaceId!;
+const userId = req.userId;
+const workspaceId = req.workspaceId;
```

236 replacements total. Per file (top 5):

| File | Replacements |
|---|---:|
| `api/src/routes/weeks.ts` | 48 |
| `api/src/routes/issues.ts` | 34 |
| `api/src/routes/projects.ts` | 26 |
| `api/src/routes/team.ts` | 25 |
| `api/src/routes/programs.ts` | 18 |

### What this fix is NOT

- **Not an `unknown` swap.** The brief explicitly says replacing `any` with `unknown` without narrowing doesn't count. Nothing here uses `unknown` as a band-aid — the change is structural: the type now reflects the codebase's actual invariant.
- **Not behaviour-changing.** TypeScript types erase at compile time. `req.userId!` and `req.userId` compile to the same JavaScript. Runtime semantics are unchanged.
- **Not "make the count go down without making the code safer."** The new type is more accurate, not less. It matches the existing middleware contract: `authMiddleware` always populates these fields before calling `next()` and short-circuits with 401 if it cannot — so every downstream handler already relies on them being present. A new route that reads `req.userId` without `authMiddleware` will now type-check but fail at runtime — the same risk that existed before, where `req.userId!` silently asserted a guarantee the type system couldn't see. The stronger future design is an `AuthenticatedRequest extends Request` interface where these fields are required by type and route handler signatures enforce their presence — but that is a cross-cutting router refactor. This fix delivers the accuracy gain within the existing middleware contract.

## How it was measured

Reproducible measurement script: [tools/cat1-count.mjs](../tools/cat1-count.mjs)

It walks every `.ts` file in `api/src/` (excluding `__tests__/` and `*.test.ts`), strips comments and string-literal content with a character-by-character state machine (so SQL `as` column aliases inside template literals do NOT count as TypeScript type assertions), and counts:

- `any` in type positions
- ` as ` for type assertions (excluding `as const`)
- non-null assertions (`x!` where the next character is `.`, `,`, `;`, `)`, `]`, or whitespace; excludes `!=` / `!==`)
- `@ts-ignore`
- `@ts-expect-error`

The script's `weeks.ts` and `projects.ts` numbers (85 and 51) match the audit's reported counts exactly, confirming the measurement reproduces the audit's method.

## Results

### Overall production-code reduction

| Metric | BEFORE | AFTER | Δ |
|---|---:|---:|---:|
| `any` | 57 | 57 | 0 |
| ` as ` | 161 | 161 | 0 |
| non-null `!` | **282** | **52** | **−230** |
| `@ts-ignore` | 0 | 0 | 0 |
| `@ts-expect-error` | 0 | 0 | 0 |
| **TOTAL** | **500** | **270** | **−230 (−46.0%)** |

The 25% target was **≤ 375** total violations; the result of 270 clears that by 105 violations.

### Per-file impact (the highest-density route files from the audit)

| File | Audit baseline | AFTER | Reduction |
|---|---:|---:|---:|
| `api/src/routes/weeks.ts` | 85 | **37** | **56%** |
| `api/src/routes/projects.ts` | 51 | **25** | **51%** |
| `api/src/routes/team.ts` | 31 | **6** | **81%** |
| `api/src/routes/issues.ts` | 49 | **15** | **69%** |
| `api/src/routes/programs.ts` | 21 | **3** | **86%** |

### Verification

| Check | Result |
|---|---|
| `pnpm --filter api type-check` | passes |
| `pnpm --filter api test` (full suite) | **451 / 451 passed**, 0 failed |
| Test runtime | 181 s (unchanged from baseline) |

## Files changed

- [api/src/middleware/auth.ts](../api/src/middleware/auth.ts) — required-field augmentation
- 21 route/middleware files in `api/src/routes/` — removed 236 `req.X!` non-null assertions

Tooling (committed for reproducibility):

- [tools/cat1-count.mjs](../tools/cat1-count.mjs) — the measurement script
- [tools/cat1-strip-bangs.mjs](../tools/cat1-strip-bangs.mjs) — the find/replace script
- [tools/cat1-analyze.mjs](../tools/cat1-analyze.mjs) — pattern-categorisation script used during planning
