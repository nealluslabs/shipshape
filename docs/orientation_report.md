# Week 4 Codebase Orientation Report

This document captures my orientation notes for Ship before audit and implementation work. The goal is to build a working mental model of the repository: what the system is, how the major packages fit together, how data moves through it, and where the highest-risk areas are likely to be.

## Phase 1: First Contact

### 1. Repository Overview

Ship is a TypeScript monorepo with three main application packages:

- `web/`: React + Vite frontend.
- `api/`: Express + Node.js backend.
- `shared/`: shared TypeScript constants and domain/API types consumed by both frontend and backend.

The root `package.json` defines workspace-level commands:

| Command | Purpose |
|---|---|
| `pnpm dev:api` | Start the API package in development mode |
| `pnpm dev:web` | Start the web package in development mode |
| `pnpm build` | Build all workspace packages |
| `pnpm build:web` | Build shared types and the production frontend |
| `pnpm build:api` | Build shared types and the API |
| `pnpm type-check` | Run TypeScript checks across packages |
| `pnpm db:migrate` | Apply database schema/migrations |
| `pnpm db:seed` | Seed the local database |
| `pnpm test` | Run the API Vitest suite |
| `pnpm test:e2e` | Run Playwright E2E tests |

Local setup has two supported paths:

- Native PostgreSQL with `api/.env.local` pointing at a local database.
- Docker Compose via `docker-compose.local.yml`, which starts Postgres, API, and web containers.

During local setup, the important non-obvious detail was that the API needs a credentialed `DATABASE_URL` when the local Postgres instance requires password auth. The app itself loads environment variables from `api/.env.local` and `api/.env`.

Local runtime reference:

| Service | Default local endpoint | Notes |
|---|---|---|
| Web app | `http://localhost:5173` | Vite dev server for the React frontend |
| API | `http://localhost:3000` | Express server; frontend proxies API calls here in local development |
| PostgreSQL | `localhost:5432` | Database named by `DATABASE_URL` |
| WebSockets | `ws://localhost:3000/events`, `ws://localhost:3000/collaboration/:doc` | Presence/events and Yjs collaboration share the API host |

Important environment variables and setup notes:

| Item | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string; must include username/password when local Postgres requires password auth |
| `SESSION_SECRET` | Signs/verifies session-related data |
| `CORS_ORIGIN` | Frontend origin allowed by API CORS configuration |
| `api/.env.local` | Local API environment file loaded during development |
| `api/.env` | Fallback API environment file |

README/setup gaps found during orientation:

- Local PostgreSQL may require password authentication even when a README example assumes trust/local auth, so `DATABASE_URL` needs credentials.
- Test runs should use an isolated test database; otherwise seed/test helpers can affect the same dev database used for manual QA.
- Production startup is AWS-oriented and can expect AWS SSM-backed secrets unless deployment-specific env handling is configured.
- Non-AWS deployment targets such as DigitalOcean need explicit environment variables and feature gates for AWS-coupled services.

Key documentation themes from `docs/`:

- Ship deliberately uses a unified document model: most product entities are rows in `documents`.
- The product is organized around programs, projects, weeks/sprints, issues, people, weekly plans, retros, and accountability workflows.
- The server is authoritative, but the editor is collaboration-aware through Yjs and WebSockets.
- The application is built with straightforward, well-known tools rather than novelty-driven architecture.
- Access control, auditability, document history, and accountability are first-class concerns.

The `shared/` package defines cross-package contracts. Important shared types include:

- `DocumentType`, `DocumentVisibility`, and document property interfaces in `shared/src/types/document.ts`.
- `ApiResponse<T>` and `ApiError` in `shared/src/types/api.ts`.
- Auth/session constants and domain types used by the backend and frontend.

Package relationship diagram:

```text
                  +----------------+
                  |    shared/     |
                  | types/constants|
                  +-------+--------+
                          |
          +---------------+---------------+
          |                               |
          v                               v
   +-------------+                 +-------------+
   |    web/     |  HTTP + WS      |    api/     |
   | React/Vite  +---------------->+ Express     |
   | TipTap/Yjs  |                 | PostgreSQL  |
   +-------------+                 +------+------+ 
                                           |
                                           v
                                  +----------------+
                                  |  PostgreSQL    |
                                  | documents-first|
                                  +----------------+
```

At runtime, `web/` calls `api/` over HTTP and WebSockets; at compile time, both packages consume `shared/` so the client and server agree on domain names, API response shapes, and document-property contracts. The API persists the unified document model in PostgreSQL.

### 2. Data Model

The database schema lives primarily in `api/src/db/schema.sql`, with migrations under `api/src/db/migrations/`.

Core tables:

| Table | Purpose |
|---|---|
| `workspaces` | Workspace container and sprint start configuration |
| `users` | Global user identities |
| `workspace_memberships` | Authorization membership and role per workspace |
| `workspace_invites` | Invite flow |
| `sessions` | Session auth with inactivity and absolute timeout fields |
| `documents` | Unified content table for wiki, issue, program, project, sprint, person, weekly plan, weekly retro, standup, and review documents |
| `document_associations` | Junction table for relationships between documents |
| `document_history` | Change history for audit/accountability workflows |
| `audit_logs` | Compliance-grade action logging |
| `files` and related tables | Uploads and file/document references |

The central idea is "everything is a document." A document row has common columns such as `id`, `workspace_id`, `document_type`, `title`, `content`, `properties`, timestamps, visibility, and soft-delete/archive fields. Type-specific data lives mostly in JSONB `properties`.

The `document_type` discriminator tells the application how to interpret each row:

| `document_type` | Product meaning | Common type-specific fields |
|---|---|---|
| `wiki` | General documentation content | Freeform editor content and visibility |
| `issue` | Work item / ticket | State, priority, assignee, source, ticket number |
| `project` | Time-bounded deliverable | Owner, ICE score, dates, status |
| `program` | Long-lived initiative or product area | Program metadata and related projects |
| `sprint` | Week/sprint planning record | Week number, sprint number, date range |
| `person` | Content-layer person profile | `properties.user_id`, role/profile metadata |
| `weekly_plan` | Weekly planning document | Week number, goals, allocations |
| `weekly_retro` | Weekly retrospective document | Week number, retro answers/history |
| `standup` | Daily/weekly status document | Status fields and week linkage |
| `weekly_review` | Accountability review document | Review state, score, manager notes |
| `feedback` | Feedback / review artifact | Feedback text and relationship metadata |

Relationships are represented by `document_associations` rather than many direct foreign keys. Common relationship types are `program`, `project`, `sprint`, and `parent`. This supports flexible graph-like relationships such as an issue belonging to a project and sprint, a project belonging to a program, or a sub-issue having a parent issue.

This model trades some relational strictness for flexibility. It makes cross-entity behavior easier because many entity types share the same content, history, visibility, and collaboration infrastructure. The cost is that queries frequently inspect JSONB fields such as `properties->>'assignee_id'`, `properties->>'week_number'`, and `properties->>'sprint_number'`, so indexing and query design matter.

### 3. Request Flow

Example user action: creating an issue.

Frontend path:

- Issue creation can originate from `web/src/components/IssuesList.tsx`, `web/src/hooks/useIssuesQuery.ts`, or the command palette.
- The hook `useCreateIssue()` calls `createIssueApi()`.
- `createIssueApi()` sends `POST /api/issues` through the shared API helper.
- React Query performs optimistic updates, then replaces the temporary issue with the server result or rolls back on error.

Backend path:

- `api/src/routes/issues.ts` registers `router.post('/', authMiddleware, ...)`.
- `authMiddleware` validates the session cookie or API token, checks expiration, verifies workspace access, updates session activity, and attaches `userId` and `workspaceId` to the request.
- The route validates request input with Zod.
- It opens a transaction and uses `pg_advisory_xact_lock` to serialize ticket number generation per workspace.
- It inserts the issue into `documents` with `document_type = 'issue'`.
- It inserts any `belongs_to` relationships into `document_associations`.
- It commits the transaction, fetches association display data, and returns the created issue JSON.

Middleware chain:

- Express security and parsing middleware from `api/src/app.ts`: Helmet, CORS, cookie parser, JSON parser, CSRF protection, and rate limiting.
- Route-level `authMiddleware` on protected API routes.
- Route-specific validation and visibility filtering.

Authentication behavior:

- Session auth uses a `session_id` cookie backed by the `sessions` table.
- API token auth is supported through `Authorization: Bearer ...` and bypasses CSRF because bearer tokens are not automatically attached by browsers.
- If a request lacks a valid session/token, protected routes return `401`.
- If the session is expired or the user has lost workspace membership, the middleware deletes or rejects the session and returns `401` or `403`.

## Phase 2: Deep Dive

### 4. Real-Time Collaboration

Real-time collaboration is implemented in `api/src/collaboration/index.ts` with `ws`, Yjs, and y-protocols.

Connection flow:

- The client opens a WebSocket connection for a document room.
- The server validates the session from the cookie header.
- The server checks that the user can access the document.
- A Yjs document is loaded or created for the room.
- Awareness state is created for cursors/presence.

Yjs sync:

- Yjs update messages use `y-protocols/sync`.
- Awareness messages use `y-protocols/awareness`.
- The server stores in-memory Yjs docs and awareness maps keyed by room/document name.
- When a user sends an update, Yjs merges it into the shared document and broadcasts the update to other clients in the room.

Concurrent editing:

- Yjs is a CRDT, so simultaneous edits from multiple users are merged without traditional locking.
- Clients eventually converge on the same document state.
- Awareness state is separate from persisted content and is used for real-time presence/cursor behavior.

Persistence:

- The server debounces persistence with a 2-second delay.
- It serializes Yjs state with `Y.encodeStateAsUpdate`.
- It converts the Yjs document back to TipTap JSON and stores it in `documents.content` as a readable fallback.
- It also writes binary state to `documents.yjs_state`.
- For weekly plan/retro documents, content changes can also write to `document_history` for accountability/audit trails.

### 5. TypeScript Patterns

The repo uses TypeScript `5.7.2`. The root `tsconfig.json` enables strict settings, and package-level configs extend the root config.

Shared types are exported from `@ship/shared` and used by both packages. Examples include:

- Discriminated unions: `DocumentType`, `IssueState`, `IssuePriority`, and document property unions.
- Utility types: route and UI code use `Partial`, `Pick`, and related object-shape helpers in update flows.
- Generics: API helpers and React Query hooks use generic response/query typing patterns.
- Type guards: `isCascadeWarningError()` in `web/src/hooks/useIssuesQuery.ts` narrows unknown errors to the custom `CascadeWarningError`.

Concrete TypeScript references:

| File | Pattern observed | Why it matters |
|---|---|---|
| `shared/src/types/document.ts` | `DocumentType`, visibility types, document property contracts | Shared source of truth for how `document_type` and JSONB `properties` are interpreted across client and server |
| `shared/src/types/api.ts` | `ApiResponse<T>` and API error shape | Keeps frontend API helpers and backend responses aligned |
| `web/src/hooks/useIssuesQuery.ts` | React Query generics and `isCascadeWarningError()` type guard | Narrows unknown API errors into actionable UI states |
| `api/src/routes/issues.ts` | Zod validation and SQL row-to-domain mapping | Shows the main type boundary where runtime database rows become typed route responses |

Patterns that required closer reading:

- JSONB-backed properties mean TypeScript knows the intended shape, but database rows still arrive as broad runtime objects.
- The shared document property interfaces include index signatures because JSONB can hold extra fields.
- Many route handlers use SQL result rows that are not strongly typed, which explains part of the type-safety audit findings.

### 6. Testing Infrastructure

Testing is split across API Vitest, web Vitest, and Playwright E2E.

Playwright:

- Tests live in `e2e/`.
- `playwright.config.ts` uses isolated worker environments.
- Each worker gets its own PostgreSQL container, API server, Vite preview server, and browser.
- Worker count is calculated from available memory and CPU to avoid overloading the machine.
- The global setup builds API and web once before workers run.
- Retries are enabled locally and in CI to reduce flake impact.

API tests:

- Route, service, auth, and collaboration tests live under `api/src`.
- Test database setup/teardown is handled by test helpers and testcontainers patterns.
- API tests are the default root `pnpm test` target.

Web tests:

- Component and hook tests live under `web/src`.
- These validate frontend utility logic, hooks, and selected components.

Observed baseline from the audit:

- API Vitest had 451 passing tests when run with the correct test environment.
- Web Vitest had 138 passing tests and 13 failing tests.
- Playwright had 882 defined E2E tests, but the full suite was not executed during the audit because of runtime size.
- Coverage tooling was added/measured with V8 coverage for the audit report.

### 7. Build and Deploy

Build process:

- Root `pnpm build` builds all packages.
- `pnpm build:shared` compiles the shared package.
- `pnpm build:api` builds shared first, then the API.
- `pnpm build:web` builds shared first, then the Vite frontend.

Docker:

- `Dockerfile` is production-oriented for the API.
- It uses a public ECR Node image, installs pnpm, installs production dependencies, copies prebuilt `shared/dist` and `api/dist`, exposes port 80, runs migrations, then starts the API.
- `Dockerfile.dev` and `Dockerfile.web` support local Docker development.
- `docker-compose.local.yml` starts Postgres, API, and web for local full-stack development.
- `docker-compose.yml` is a simpler optional Postgres-only local setup.

Terraform:

- Infrastructure lives in `terraform/`.
- The intended AWS architecture is:
  - CloudFront + S3 for the React frontend.
  - ALB + Elastic Beanstalk Docker app for the API.
  - Aurora PostgreSQL for the database.
  - SSM Parameter Store for secrets/config.
  - VPC, subnets, security groups, WAF, and logging configuration.
- The Terraform directory supports environment-specific infrastructure under `terraform/environments/dev` and `terraform/environments/prod`.

CI/CD:

- No `.github/workflows` directory was present in this local checkout.
- Deployment is script/documentation driven through `DEPLOYMENT.md`, Terraform, and scripts such as `deploy-api.sh`, `deploy-frontend.sh`, and `init-database.sh`.

## Phase 3: Synthesis

### 8. Architecture Assessment

Strongest architectural decisions:

1. Unified document model.
   This gives the product one shared foundation for content, visibility, relationships, history, and collaboration. It makes the system flexible and reduces the need to build separate infrastructure for every new entity type.

2. Shared TypeScript package.
   `@ship/shared` gives the frontend and backend a common vocabulary for document types, properties, auth constants, and API shapes. This reduces drift between client assumptions and server behavior.

3. E2E-heavy test design with isolated environments.
   The Playwright setup is unusually thoughtful. Per-worker database/API/frontend isolation makes tests closer to real user flows while reducing cross-test contamination.

Weakest points:

1. JSONB-heavy query patterns.
   The unified model depends on many property extractions in SQL. Without targeted functional indexes and careful query design, performance can degrade as the document table grows.

2. Type safety at route/database boundaries.
   SQL rows often enter the application as broad untyped objects, leading to `any`, assertions, and fragile assumptions in route handlers.

3. Shared middleware costs on every request.
   Authentication and visibility checks are essential, but they run on most protected routes. Repeated session updates and workspace membership checks can dominate tail latency under concurrent load.

What I would tell a new engineer first:

- Start with the document model. Nearly every feature is a specialized view or workflow over `documents`, `properties`, and `document_associations`.
- Then trace one route end-to-end from React Query to Express to SQL.
- Be careful before adding new tables or entity-specific logic. The system usually wants new behavior expressed as document types, properties, associations, and shared editor/workflow patterns.

What would break first at 10x users:

- Tail latency from shared middleware and database connection pool pressure.
- JSONB property filters without enough functional indexes.
- Large frontend chunks from editor/collaboration dependencies.
- WebSocket collaboration memory/connection pressure if many users edit concurrently.
- E2E runtime and local developer feedback loops unless test selection and CI parallelism are tuned.

