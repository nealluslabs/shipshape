# Discovery Write-Up

This document captures three things I learned while orienting myself in the ShipShape codebase. Each discovery includes where I found it, why it matters, and how I would apply the idea in a future project.

## 1. Unified Document Model With a `document_type` Discriminator

**Where found:** `shared/src/types/document.ts:34-215`, `api/src/db/schema.sql`, and related route queries under `api/src/routes/`.

**What I discovered:** ShipShape models many product concepts as one shared `documents` table rather than separate tables for every entity. The shared TypeScript type `DocumentType` defines values such as `issue`, `program`, `project`, `sprint`, `person`, `wiki`, `weekly_plan`, `weekly_retro`, `standup`, and `weekly_review`, while type-specific metadata lives in JSONB `properties`.

**Why it matters:** This design gives docs, issues, projects, sprints, and accountability artifacts the same foundation for visibility, history, relationships, and collaboration. The tradeoff is that SQL queries often filter on JSONB properties, so type safety and database indexing become especially important.

**How I would apply it later:** I would use this pattern when building a product where many entities share lifecycle, permissions, search, and collaboration behavior. I would pair it with strong shared TypeScript types, explicit discriminators, and functional indexes for common JSONB query paths.

## 2. Yjs CRDT Collaboration With Server-Side Persistence

**Where found:** `api/src/collaboration/index.ts:88-340` and `api/src/collaboration/index.ts:603-628`.

**What I discovered:** ShipShape uses Yjs documents in memory for collaborative editing, tracks awareness state separately for presence/cursors, and persists document state after debounced changes. The server serializes the Yjs state with `Y.encodeStateAsUpdate`, stores binary state, and also keeps readable editor content as a fallback.

**Why it matters:** This is a practical production pattern for real-time editing. Yjs handles concurrent edits without traditional locks, while server-side persistence keeps the system authoritative and recoverable after reconnects or restarts.

**How I would apply it later:** For future collaborative editors, I would separate CRDT state, awareness/presence, and persistence concerns the same way. I would also add defensive WebSocket message validation early, because malformed collaboration payloads can otherwise affect process stability.

## 3. Resource-Aware Playwright Worker Isolation

**Where found:** `playwright.config.ts:4-84`.

**What I discovered:** The Playwright setup is designed around per-worker isolation. Each worker can get its own PostgreSQL container, API server, Vite preview server, and browser context, and the worker count is calculated from available memory and CPU.

**Why it matters:** End-to-end tests are often flaky because workers share state or overload the machine. This setup reduces cross-test contamination and avoids blindly starting more workers than the local environment can handle.

**How I would apply it later:** I would use the same approach for full-stack E2E suites: isolate database and server state per worker, calculate safe parallelism from the machine, and document the memory tradeoff so developers can tune worker count locally or in CI.
