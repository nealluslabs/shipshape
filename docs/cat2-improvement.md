# Category 2 Improvement: Bundle Size

## Root cause

The audit identified a single dominant problem: the main entry chunk was **2,073.70 kB** — far above what a login or list view actually needs to execute. Code splitting existed in the project but was not protecting initial-load JS. Three classes of waste accounted for almost all of it:

| Class | Audit finding | Why it shipped in the entry chunk |
|---|---|---|
| Heavy deps eagerly imported | `emoji-picker-react` 409 kB, `highlight.js` 387 kB, `yjs` 271 kB | Static imports at file scope (e.g. `import EmojiPicker from 'emoji-picker-react'` and the `Editor` component being statically imported by document pages) |
| Dev-only code in production | `ReactQueryDevtools` imported and rendered unconditionally | Not gated by `import.meta.env.DEV`, so Rollup couldn't tree-shake it |
| Unused dep | `@tanstack/query-sync-storage-persister` | Listed in `web/package.json` but referenced nowhere in `web/src` |

The fix was to apply five surgical changes that move heavy work behind code-splitting or eliminate it entirely, while leaving runtime behaviour untouched.

Source for baseline measurements: [docs/audit_report.md](audit_report.md) Category 2.

## What changed

### 1. Lazy-load `emoji-picker-react` inside the picker component

[web/src/components/EmojiPicker.tsx](../web/src/components/EmojiPicker.tsx)

The library only renders when a user clicks the project's emoji icon. The previous code eagerly imported it for every page load:

```diff
-import EmojiPicker, { Theme, EmojiClickData } from 'emoji-picker-react';
+import type { EmojiClickData, Theme } from 'emoji-picker-react';
+
+const EmojiPicker = lazy(() => import('emoji-picker-react'));
```

The runtime `Theme` enum import was the subtle trap — even a single named import from the package would cause its module to evaluate at app load and partially defeat the lazy load. Switching to `import type` plus a string literal cast (`theme={'dark' as Theme}`) eliminates the runtime import entirely. The `<EmojiPicker>` JSX is wrapped in a sized `<Suspense fallback>` so the popover doesn't shift layout when opened.

**Effect:** entire `emoji-picker-react.esm` module (271.11 kB) split into its own chunk, fetched only when the picker is opened.

### 2. Gate `ReactQueryDevtools` to dev builds only

[web/src/main.tsx](../web/src/main.tsx)

```diff
-import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
+const ReactQueryDevtools = import.meta.env.DEV
+  ? lazy(() => import('@tanstack/react-query-devtools').then(m => ({ default: m.ReactQueryDevtools })))
+  : null;
```

```diff
-<ReactQueryDevtools initialIsOpen={false} />
+{ReactQueryDevtools && (
+  <Suspense fallback={null}>
+    <ReactQueryDevtools initialIsOpen={false} />
+  </Suspense>
+)}
```

In production builds Vite replaces `import.meta.env.DEV` with the literal `false`, the ternary collapses to `null`, the lazy `import()` becomes unreachable, and Rollup tree-shakes the entire `@tanstack/react-query-devtools` package out of the bundle.

**Verification:** `grep -l "ReactQueryDevtools" web/dist/assets/*.js` returns zero matches in the production build.

### 3. Remove unused `@tanstack/query-sync-storage-persister`

[web/package.json](../web/package.json)

The audit flagged this as a likely-unused dep; a `grep` of `web/src` for any reference returned zero hits. Removed the line from `dependencies` and ran `pnpm install`.

**Effect:** the package and its transitive deps no longer land in `node_modules`, and Rollup doesn't see it during bundling.

### 4. Replace `lowlight`'s `common` preset with an explicit language set

[web/src/components/Editor.tsx](../web/src/components/Editor.tsx)

`lowlight`'s `common` preset registers **37 highlight.js languages** (~300 kB shipped in the main chunk). The app only needs the languages a productivity-app user is realistically going to paste into a code block:

```diff
-import { common, createLowlight } from 'lowlight';
+import { createLowlight } from 'lowlight';
+import bash from 'highlight.js/lib/languages/bash';
+import css from 'highlight.js/lib/languages/css';
+import diff from 'highlight.js/lib/languages/diff';
+import javascript from 'highlight.js/lib/languages/javascript';
+import json from 'highlight.js/lib/languages/json';
+import markdown from 'highlight.js/lib/languages/markdown';
+import python from 'highlight.js/lib/languages/python';
+import shell from 'highlight.js/lib/languages/shell';
+import sql from 'highlight.js/lib/languages/sql';
+import typescript from 'highlight.js/lib/languages/typescript';
+import xml from 'highlight.js/lib/languages/xml';
+import yaml from 'highlight.js/lib/languages/yaml';
```

```diff
-const lowlight = createLowlight(common);
+const lowlight = createLowlight();
+lowlight.register('bash', bash);
+// ... 11 more registrations, including common aliases (js, ts, md, py, sh, html, yml)
```

`highlight.js` was already installed transitively via `lowlight`, but pnpm's strict node_modules layout doesn't expose transitive deps to direct imports — so `highlight.js` was added as an explicit dependency of `@ship/web`. No new code shipped: it was already in `node_modules`.

**Effect:** 25 unused language modules tree-shaken out. Code blocks tagged with an unregistered language fall back to plain-text rendering — no broken behaviour, just no syntax highlighting for esoteric languages.

### 5. Lazy-load the `Editor` component at its two direct import sites

[web/src/components/UnifiedEditor.tsx](../web/src/components/UnifiedEditor.tsx) and [web/src/pages/PersonEditor.tsx](../web/src/pages/PersonEditor.tsx)

The biggest single contributor remained: `Editor.tsx` statically imports the entire TipTap stack (10+ packages), all custom extensions, Yjs + `y-websocket` + `y-indexeddb`, `lowlight` + highlight.js languages, and `diff-match-patch`. The editor only renders on document, person, project, program, and sprint detail pages — login, issues list, projects list, programs list, and the team grid never need it.

```diff
-import { Editor } from '@/components/Editor';
+const Editor = lazy(() => import('@/components/Editor').then(m => ({ default: m.Editor })));
```

The `<Editor />` JSX in both files was wrapped in `<Suspense fallback={<EditorSkeleton />}>`. The skeleton renders the same overall page geometry (header bar + content area with placeholder lines) so the page doesn't jump while the lazy chunk is fetched.

**Scope discipline:** only `Editor` itself was made lazy at its two direct import sites. `UnifiedEditor` and `PersonEditor` (which wrap `Editor`) stayed eagerly imported — splitting at the wrapper layer would have required testing every consumer route and tab path, which is out of scope for this surgical fix.

**Effect:** entire editor subtree (TipTap, Yjs, lowlight, extensions, diff-match-patch) moves into a lazy chunk, fetched only when the user navigates to a page that renders an editor.

## How it was measured

| Step | Method |
|---|---|
| Build | `pnpm --filter web build` (with `VITE_API_URL=''` set in PowerShell because the existing script used Unix-style env-var syntax that doesn't work in PowerShell) |
| Initial-load JS | The exact size of the chunk referenced by `<script type="module" src="...">` in `dist/index.html` |
| Total JS | Sum of every `.js` file in `dist/assets/` |
| Verification of lazy chunks | Confirmed `dist/index.html` references only one entry script and contains zero `<link rel="modulepreload">` directives, so any other chunk in `dist/assets/` is only fetched via dynamic `import()` |
| Verification of dev-only elimination | `grep -l ReactQueryDevtools web/dist/assets/*.js` returns no matches |

The acceptance target was **≥ 20% reduction in initial-load JS** (main entry chunk ≤ 1,658.96 kB).

## Results

### Main entry chunk

| | BEFORE | AFTER |
|---|---:|---:|
| File | `index-C2vAyoQ1.js` | `index-MWPAVsPJ.js` |
| Size | 2,073.70 kB | **969.32 kB** |
| Reduction | — | **−1,104.38 kB (−53.26%)** ✅ |

The main chunk dropped from 2,073.70 kB to 969.32 kB — well past the 20% target (≤ 1,658.96 kB) by 41.6 percentage points.

### Bundle inventory after changes

| Chunk | Size | When loaded |
|---|---:|---|
| `index-MWPAVsPJ.js` (entry) | 969.32 kB | Always (initial page) |
| `index-DJra_JKp.js` (shared async) | 354.75 kB | With Editor lazy chunk |
| `Editor-Ckou9acx.js` | 351.40 kB | First doc / person / project / program / sprint page |
| `emoji-picker-react.esm-BY5o4Gf5.js` | 271.11 kB | First emoji-picker open |
| `index-C9JOWHyo.js` (shared async) | 23.68 kB | With one of the lazy chunks |
| 260 other chunks | each ≤ 17 kB | Route-level and icon-level splits |

### Total bundle (informational)

| | BEFORE | AFTER | Δ |
|---|---:|---:|---:|
| Total JS | 2,250.45 kB | 2,147.24 kB | −4.6% |
| Total CSS | 66.51 kB | 66.54 kB | +0.04 kB |
| Grand total | 2,316.96 kB | 2,213.78 kB | −4.5% |

Total bundle barely changed and that is expected: the dominant changes move heavy modules out of the entry chunk into lazy chunks rather than removing code entirely. The user still downloads the editor — just only when they need it.

## What did NOT change

- Component public APIs: `EmojiPickerPopover`, `Editor`, and the `UnifiedEditor` / `PersonEditor` props are identical.
- Editor behaviour: Yjs/WebSocket setup, autosave, TipTap extensions, and the comment/AI scoring overlays all run with the same code path after the lazy chunk loads.
- Build process: still `pnpm --filter web build`; the only difference is the env-var assignment style required by PowerShell.
- Tests: no test files modified.

The lazy-load adds a Suspense fallback for the editor chunk on first navigation to an editor surface. On modern broadband this is ~100–300 ms and the skeleton matches the editor's layout so the page does not jump.
