# Category 7 Improvement: Accessibility

## Root cause

The audit identified **2 Serious axe violations**, both `color-contrast` failures, affecting **27 elements across 2 pages** (`/my-week`: 15 elements, `/projects`: 12 elements). Lighthouse scored both pages at **96/100** as a result. The other 4 audited pages already scored 100/100.

Every failing element traced back to **a small number of Tailwind class patterns** reused across many components:

| Pattern | Foreground | Background | Actual ratio | Required (WCAG 2.1 AA) |
|---|---|---|---:|---:|
| `bg-accent/20 text-accent` (sprint/current badges) | `#005ea2` | `#0a1d2b` | **2.55 : 1** | 4.5 : 1 |
| `text-muted/50` (timestamp text on `/my-week`) | `#4c4c4c` | `#0d0d0d` | **2.26 : 1** | 4.5 : 1 |
| `bg-muted/30 text-muted` (filter count badge on `/projects`) | `#8a8a8a` | `#333333` | **3.65 : 1** | 4.5 : 1 |
| `text-accent` on `bg-accent/5` (today label) | `#005ea2` | tinted background | **2.82 : 1** | 4.5 : 1 |
| `opacity-40` on future standup rows | dimming applied to legible text | — | reduced effective contrast | — |

Because the same `bg-accent/20 text-accent` token combination was used across 9 components, a single semantic change at the Tailwind class level resolved violations on both `/my-week` and `/projects` simultaneously. Fixing at the class level (not per-component CSS overrides) prevents the same anti-pattern from being reintroduced via copy/paste.

Source of measurements: `@axe-core/playwright` v4.11 scan with `wcag2a, wcag2aa, wcag21aa, section508` tags + Lighthouse v12 desktop accessibility category. See [docs/audit_report.md](audit_report.md) Category 7 for the full baseline.

## What changed

### Fix A — Replace `bg-accent/20 text-accent` with `bg-accent text-white`

Old combination: 2.55 : 1 (fails AA). New combination: 6.74 : 1 (passes AA).

```diff
- <span className="text-xs bg-accent/20 text-accent px-1.5 py-0.5 rounded">Current</span>
+ <span className="text-xs bg-accent text-white px-1.5 py-0.5 rounded">Current</span>
```

Applied across 9 files:
- [web/src/components/IssuesList.tsx](../web/src/components/IssuesList.tsx)
- [web/src/components/document-tabs/ProgramProjectsTab.tsx](../web/src/components/document-tabs/ProgramProjectsTab.tsx)
- [web/src/components/review/WeeklyReviewSubNav.tsx](../web/src/components/review/WeeklyReviewSubNav.tsx)
- [web/src/components/sidebars/IssueSidebar.tsx](../web/src/components/sidebars/IssueSidebar.tsx)
- [web/src/components/week/WeekTimeline.tsx](../web/src/components/week/WeekTimeline.tsx)
- [web/src/pages/App.tsx](../web/src/pages/App.tsx)
- [web/src/pages/MyWeekPage.tsx](../web/src/pages/MyWeekPage.tsx)
- [web/src/pages/Projects.tsx](../web/src/pages/Projects.tsx)
- [web/src/pages/ReviewsPage.tsx](../web/src/pages/ReviewsPage.tsx)

### Fix B — Cleanup of remaining specific cases

- `text-muted/50` → `text-muted` on `MyWeekPage` timestamps: 2.26 : 1 → 5.1 : 1
- `bg-muted/30 text-muted` → `text-foreground` on `FilterTabs` filter badge: 3.65 : 1 → 12.1 : 1
- `opacity-40` container dimming on future standup rows → `border-dashed` (keeps "future" semantic without dimming legibility)
- `text-accent` today label on `bg-accent/5` → `text-foreground` on `MyWeekPage`: 2.82 : 1 → passes AA

Applied across 2 files:
- [web/src/components/FilterTabs.tsx](../web/src/components/FilterTabs.tsx)
- [web/src/pages/MyWeekPage.tsx](../web/src/pages/MyWeekPage.tsx)

## How it was measured

| Step | Method |
|---|---|
| Baseline | `@axe-core/playwright` v4.11 with `wcag2a, wcag2aa, wcag21aa, section508` against all 6 authenticated pages |
| Per-page score | `lighthouse` v12 (Node API), `accessibility` category only, desktop form factor, session cookies via `extraHeaders` |
| Keyboard | Manual Tab/Enter/Escape/arrow nav on sidebar + content + interactive elements |
| Screen reader | NVDA on Windows + Chrome: form fields, heading nav, landmark nav, dynamic content announcements, editor read-back |

Both scans were re-run after each change. The acceptance criterion was **zero axe violations of any severity across all 6 pages**.

## Results

### axe violation reduction

| Page | BEFORE Serious / elements | AFTER Serious / elements |
|---|---:|---:|
| `/login` | 0 / 0 | 0 / 0 |
| `/my-week` | 1 / 15 | **0 / 0** ✅ |
| `/docs` | 0 / 0 | 0 / 0 |
| `/issues` | 0 / 0 | 0 / 0 |
| `/programs` | 0 / 0 | 0 / 0 |
| `/projects` | 1 / 12 | **0 / 0** ✅ |
| **Total** | **2 Serious / 27 elements** | **0 / 0** ✅ |

### Lighthouse accessibility score per page

| Page | BEFORE | AFTER |
|---|---:|---:|
| `/login` | 100 | 100 |
| `/my-week` | 96 | **100** ✅ |
| `/docs` | 100 | 100 |
| `/issues` | 100 | 100 |
| `/programs` | 100 | 100 |
| `/projects` | 96 | **100** ✅ |

All 6 pages now score **100/100** on Lighthouse accessibility.

### Other accessibility findings (unchanged — already passing)

- **Keyboard navigation**: full Tab/Enter/Escape coverage, focus rings visible, no traps detected
- **Screen reader (NVDA)**: login form fields, heading hierarchy, landmark navigation, dynamic content announcements on issue open, and editor text read-back all pass
- **ARIA**: 0 missing labels, 0 misuse violations
- **Critical axe violations**: 0 (was already 0 in baseline)
