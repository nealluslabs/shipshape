# DigitalOcean Deployment Runbook

End-to-end guide for deploying `master` to a DigitalOcean Droplet using Docker Compose, then running the Cat 8 security probe against the live instance.

**Live deployment:** `http://107.170.33.89`

## 1. Branch contents

These deploy-readiness changes are now merged into `master`:

| Change | File | Why |
|---|---|---|
| SSM lookup gated by `SECRET_PROVIDER` | [`api/src/config/ssm.ts`](../api/src/config/ssm.ts) | Unconditional AWS SSM call crashed startup on non-AWS hosts. Now opt-in. |
| WS-004 fix (Yjs decoder crash) | [`api/src/collaboration/index.ts`](../api/src/collaboration/index.ts) | Random bytes to `/collaboration/:doc` used to crash the API process. Now closes the WS with code 1003 instead. |
| File-uploads feature gate | [`api/src/routes/files.ts`](../api/src/routes/files.ts) | `FILE_STORAGE_PROVIDER=disabled` returns 501; default in prod. |
| AI-analysis feature gate | [`api/src/services/ai-analysis.ts`](../api/src/services/ai-analysis.ts), [`api/src/routes/ai.ts`](../api/src/routes/ai.ts) | `AI_PROVIDER=disabled` returns 501 from analyze routes; `/status` still works. |
| PIV / CAIA feature gate | [`api/src/services/caia.ts`](../api/src/services/caia.ts) | `CAIA_ENABLED=true` required to enable; otherwise short-circuits before any Secrets Manager call. |
| `COOKIE_SECURE` gate | [`api/src/app.ts`](../api/src/app.ts), [`api/src/routes/auth.ts`](../api/src/routes/auth.ts), [`api/src/middleware/auth.ts`](../api/src/middleware/auth.ts), [`api/src/routes/invites.ts`](../api/src/routes/invites.ts) | `COOKIE_SECURE=false` allows session cookies to work over HTTP (Droplet has no TLS). |
| Probe self-throttle | [`tools/security-probe.mjs`](../tools/security-probe.mjs) | `PROBE_THROTTLE_MS=700` keeps the probe under prod's 100/min API rate limit. |
| Probe env-var URLs | [`tools/security-probe.mjs`](../tools/security-probe.mjs) | `API_URL` / `WEB_URL` / `PROBE_EMAIL` / `PROBE_PASSWORD` let the probe target any host. |
| Multi-stage API Dockerfile | [`Dockerfile.do`](../Dockerfile.do) | Builder stage compiles TypeScript; runtime stage copies artifacts + prod deps only. |
| Multi-stage web Dockerfile | [`Dockerfile.web.do`](../Dockerfile.web.do) | Builder stage runs Vite build; runtime stage is nginx serving static assets. |
| Reviewer dashboard Dockerfile | [`Dockerfile.reviewer.do`](../Dockerfile.reviewer.do) | Builds the static reviewer dashboard and serves it via nginx on port 8081. |
| nginx config | [`nginx.do.conf`](../nginx.do.conf) | Proxies `/api`, `/health`, `/collaboration`, and `/events` (WebSocket) to the API container. |
| Docker Compose spec | [`docker-compose.do.yml`](../docker-compose.do.yml) | Defines postgres, api, web, and reviewer services. Credentials come from `.env`. |

## 2. Prerequisites

- A DigitalOcean Droplet running Ubuntu (1 vCPU / 2 GB RAM minimum)
- Docker installed on the Droplet (`curl -fsSL https://get.docker.com | sh`)
- SSH access to the Droplet
- The repo cloned on the Droplet from `https://labs.gauntletai.com/deaniwuchukwu/shipshape.git`

## 3. Required environment variables

Create a `.env` file in the repo root on the Droplet. **Do not commit this file.**

| Var | Value |
|---|---|
| `NODE_ENV` | `production` |
| `SECRET_PROVIDER` | `env` (skips AWS SSM) |
| `SESSION_SECRET` | `openssl rand -hex 32` output |
| `CORS_ORIGIN` | `http://107.170.33.89` |
| `PORT` | `8080` |
| `COOKIE_SECURE` | `false` (HTTP-only Droplet) |
| `FILE_STORAGE_PROVIDER` | `disabled` |
| `AI_PROVIDER` | `disabled` |
| `CAIA_ENABLED` | `false` |
| `POSTGRES_DB` | `shipshape` |
| `POSTGRES_USER` | `ship` |
| `POSTGRES_PASSWORD` | *(choose a password)* |

`DATABASE_URL` is constructed automatically by `docker-compose.do.yml` from the `POSTGRES_*` vars — do not set it manually.

## 4. Deploy

```bash
# SSH into the Droplet
ssh root@107.170.33.89

# Clone and checkout
git clone https://labs.gauntletai.com/deaniwuchukwu/shipshape.git
cd shipshape
git checkout master

# Create .env (fill in SESSION_SECRET and POSTGRES_PASSWORD)
nano .env

# Build and start all services (postgres, api, web)
docker compose -f docker-compose.do.yml up -d --build
```

The first build takes ~3 minutes (TypeScript compilation inside Docker). On subsequent deploys:

```bash
git pull origin master
docker compose -f docker-compose.do.yml up -d --build
```

## 5. Verify the deploy

```bash
curl http://107.170.33.89/health
# → {"status":"ok"}
```

Open `http://107.170.33.89` in a browser — you should see the ShipShape login page.

Open `http://107.170.33.89:8081` in a browser — you should see the reviewer dashboard with the docs sidebar.

## 6. Seed the deployed DB

The probe authenticates as `dev@ship.local`. Seed the DB once after first deploy:

```bash
# Step 1: base seed (creates workspace, 11 users, documents)
docker compose -f docker-compose.do.yml exec api node dist/db/seed.js

# Step 2: top up to audit_report.md totals (20 users / 688 docs)
docker compose -f docker-compose.do.yml exec api mkdir -p /app/tools
docker compose -f docker-compose.do.yml exec api sh -c \
  "echo 'DATABASE_URL=postgresql://ship:<POSTGRES_PASSWORD>@postgres:5432/shipshape?sslmode=disable' > /app/api/.env.local"
# Replace <POSTGRES_PASSWORD> with the exact value from the Droplet's .env file.
docker cp tools/seed-audit-fixture.mjs shipshape-api-1:/app/tools/seed-audit-fixture.mjs
docker compose -f docker-compose.do.yml exec api node /app/tools/seed-audit-fixture.mjs
```

Expected output from step 2:
```
Users: 20 ← 20  ✓
Documents: 688 ← 688  ✓
Issues: 104 ← 104  ✓
```

Login credentials: `dev@ship.local` / `admin123`

## 7. Run the Cat 8 security probe against the live instance

```bash
# From a local checkout of the repo (master branch)
API_URL=http://107.170.33.89 \
WEB_URL=http://107.170.33.89 \
PROBE_EMAIL=dev@ship.local \
PROBE_PASSWORD=admin123 \
PROBE_THROTTLE_MS=700 \
pnpm security:audit
```

On Windows PowerShell:

```powershell
$env:API_URL="http://107.170.33.89"
$env:WEB_URL="http://107.170.33.89"
$env:PROBE_EMAIL="dev@ship.local"
$env:PROBE_PASSWORD="admin123"
$env:PROBE_THROTTLE_MS="700"
pnpm security:audit
```

`PROBE_THROTTLE_MS=700` spaces probe HTTP calls to stay under the 100/min rate limit. Without it, the probe gets 429s and reports false-positive failures.

Outputs land in:
- `tools/security-results/probe-latest.md` — human-readable per-run scratchpad
- `tools/security-results/probe.json` — machine-readable result (the authoritative output reviewers should reference)

Note: dependency CVE results (`DEP-*`) are produced by `pnpm audit` against the reviewer's local lockfile. Run the probe from the same branch and commit that was deployed (`master`) to ensure the lockfile matches.

Expected results: same FAIL/PASS pattern as the after-state in `tools/security-results/after.json` (HDR-004 PASS, INPUT-001 PASS, INPUT-004 PASS, WS-004 PASS, AUTH-* PASS, 10 dep CVEs FAIL).

## 8. What's still AWS-coupled and OFF by default

By design these features return 501 unless explicitly enabled:

- File uploads (S3)
- AI analysis (Bedrock)
- PIV smart-card auth (CAIA / Secrets Manager)

Re-enabling any of them requires setting the corresponding feature-gate env var and providing AWS credentials. See the feature-gate files listed in section 1.
