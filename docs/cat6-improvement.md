# Category 6 Improvement: Runtime Errors

## Root cause

The audit identified three concrete error-handling gaps in the production app:

1. **Missing error boundaries.** [web/src/main.tsx](../web/src/main.tsx) did not wrap either the truly-public route tree or the authenticated provider stack in an `ErrorBoundary`. A render failure in `WorkspaceProvider`, `AuthProvider`, `RealtimeEventsProvider`, the anonymous feedback page, or any descendant view would white-screen the user with no recovery affordance.

2. **No visible offline indicator.** When the browser went offline, the app kept rendering normally with no global signal to the user. Edits were being buffered locally (in the editor) but the user had no way to know their changes were not syncing.

3. **`quietGet` / `quietPost` / `quietPatch` fired requests when offline.** Each authenticated page navigation triggered background fetches from `PlanQualityBanner` (`GET /api/ai/status`, `GET /api/documents/:id`, `GET /api/weekly-plans?...`) and `QualityAssistant`. When offline, every one of these surfaced `ERR_INTERNET_DISCONNECTED` in the console — once per navigation, unbounded. The helpers were duplicated in both consumer files, so there was no single place to add an offline guard.

Source: [docs/audit_report.md](audit_report.md) Category 6 findings #1, #2, #3.

## What changed

### 1. Centralize the quiet API helpers in one module

The duplicated local `quietGet` / `quietPost` / `quietPatch` definitions in `web/src/components/PlanQualityBanner.tsx` and `web/src/components/sidebars/QualityAssistant.tsx` were replaced with imports from a new shared module: [web/src/lib/quietApi.ts](../web/src/lib/quietApi.ts).

The shared module adds a single offline guard at the entry of every helper:

```typescript
function isOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}

function offlineResponse(): Response {
  return new Response(null, { status: 503, statusText: 'Offline' });
}

export async function quietGet(endpoint: string): Promise<Response> {
  if (!isOnline()) return offlineResponse();
  return fetch(`${API_URL}${endpoint}`, { credentials: 'include' });
}
// quietPost and quietPatch get the same `if (!isOnline()) return offlineResponse();` guard.
```

Because callers already check `res.ok` and fall through to their no-data branch, a synthetic 503 response is the lowest-impact way to short-circuit while preserving every existing call-site behavior. No caller code needed to be modified beyond swapping the import line.

This is the centralization point the audit asked for: any future consumer of `quietGet` automatically inherits the offline guard — no per-call-site discipline required.

### 2. Add `useOnlineStatus` hook + global `OfflineIndicator` banner

New hook: [web/src/hooks/useOnlineStatus.ts](../web/src/hooks/useOnlineStatus.ts) — reads `navigator.onLine` and re-renders consumers on `online` / `offline` window events.

New component: [web/src/components/OfflineIndicator.tsx](../web/src/components/OfflineIndicator.tsx) — renders a small persistent banner at the bottom of the viewport when offline. Uses `role="status"` and `aria-live="polite"` so screen readers announce the transition without interrupting the user. Removed from the DOM entirely when online, so no rendering cost during normal usage.

Mounted once at the app shell in `main.tsx` (alongside `MutationErrorToast`), so it is visible on every page.

### 3. Two `ErrorBoundary` instances in `main.tsx`

The existing [web/src/components/ui/ErrorBoundary.tsx](../web/src/components/ui/ErrorBoundary.tsx) component was used unchanged. It already provides a "Try Again" button that resets the boundary's `hasError` state.

Two boundaries placed at distinct, defensible points:

```tsx
<Routes>
  {/* Boundary A: protects the truly-public anonymous feedback route. */}
  <Route
    path="/feedback/:programId"
    element={
      <ErrorBoundary>
        <PublicFeedbackPage />
      </ErrorBoundary>
    }
  />
  {/* Boundary B: protects the authenticated provider stack and every
       descendant route. Catches failures in WorkspaceProvider /
       AuthProvider / RealtimeEventsProvider initialization as well as
       any render error in the routed view. */}
  <Route
    path="/*"
    element={
      <ErrorBoundary>
        <WorkspaceProvider>
          <AuthProvider>
            <RealtimeEventsProvider>
              <AppRoutes />
            </RealtimeEventsProvider>
          </AuthProvider>
        </WorkspaceProvider>
      </ErrorBoundary>
    }
  />
</Routes>
```

The two boundaries protect distinct concerns:

- **Boundary A** — anonymous public route. Failure here was the most visible white-screen risk for non-authenticated users (people opening a public feedback link).
- **Boundary B** — provider initialization + the entire authenticated tree. Failures in `WorkspaceProvider` / `AuthProvider` / `RealtimeEventsProvider` previously bubbled past every component and white-screened the app shell.

## How it was measured

| Test | Method |
|---|---|
| Normal usage, online | Navigate `/my-week` → `/issues` → `/projects` → `/programs` → open a wiki doc → type in editor. Console must stay at 0 errors. |
| Offline navigation noise | DevTools → Network → Offline. Navigate across `/my-week`, `/issues`, `/projects`. Inspect Network tab for `ERR_INTERNET_DISCONNECTED` entries from `quietGet`-backed calls. |
| Render-failure recovery | Temporarily throw inside a child component (e.g., add `throw new Error('test')` in a route's render). Verify the page shows the `ErrorBoundary` fallback with a "Try Again" button instead of a white screen. |
| Offline indicator visibility | Toggle DevTools Network Offline → expect banner to appear. Toggle back to Online → banner must disappear. Verify `role="status"` and `aria-live="polite"` via DOM inspection. |

## Results

| Test | BEFORE | AFTER | Evidence |
|---|---|---|---|
| Console errors during normal navigation | 0 | 0 (unchanged) | — |
| `ERR_INTERNET_DISCONNECTED` per page navigation when offline | Multiple per navigation (from `PlanQualityBanner` + `QualityAssistant` `quietGet` calls) | **0** — `quietGet` returns a synthetic 503 without attempting the request | [02-offline-request-suppression.png](screenshots/02-offline-request-suppression.png) |
| Render failure (forced throw in a child) | White screen, no recovery | `ErrorBoundary` fallback with "Try Again" button | [03-error-boundary-fallback.png](screenshots/03-error-boundary-fallback.png) |
| Visible offline state | None | Banner with `role="status"` `aria-live="polite"` appears when offline, disappears when online | [01-offline-banner-visible.png](screenshots/01-offline-banner-visible.png) |

### Evidence screenshots

| # | Capture | What it shows |
|---|---|---|
| 1 | [01-offline-banner-visible.png](screenshots/01-offline-banner-visible.png) | The amber `OfflineIndicator` banner anchored at the bottom of the viewport while DevTools is set to **Offline**. Confirms the indicator renders only when offline and surfaces a user-readable message. |
| 2 | [02-offline-request-suppression.png](screenshots/02-offline-request-suppression.png) | Network tab in DevTools, throttling set to **Offline**, filter set to `ai/status`, and an empty request list. Before the fix this filter would have shown one failing `ai/status` request per navigation; after the fix the offline guard short-circuits every `quietGet` call so none are attempted. |
| 3 | [03-error-boundary-fallback.png](screenshots/03-error-boundary-fallback.png) | The page-level `ErrorBoundary` fallback rendered after a forced render-time throw in `DocumentsPage` — "Something went wrong" message + "Try Again" recovery button — instead of the white screen the same throw would have produced before the boundary was added. |

The audit's #4 (silent setup-status / CAIA failures) and #5 (403 from `/api/ai/analyze-plan`) findings are intentionally not addressed in this category — they involve product / environment-configuration decisions outside the runtime-error scope of this fix.

## Files changed

New:
- [web/src/lib/quietApi.ts](../web/src/lib/quietApi.ts)
- [web/src/hooks/useOnlineStatus.ts](../web/src/hooks/useOnlineStatus.ts)
- [web/src/components/OfflineIndicator.tsx](../web/src/components/OfflineIndicator.tsx)

Modified:
- [web/src/main.tsx](../web/src/main.tsx) — added 2 ErrorBoundary wrappers, mounted OfflineIndicator
- [web/src/components/PlanQualityBanner.tsx](../web/src/components/PlanQualityBanner.tsx) — removed 49 lines of duplicated quiet helpers; imports from `@/lib/quietApi`
- [web/src/components/sidebars/QualityAssistant.tsx](../web/src/components/sidebars/QualityAssistant.tsx) — removed 36 lines of duplicated quiet helpers; imports from `@/lib/quietApi`
