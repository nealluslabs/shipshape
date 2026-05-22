# DigitalOcean Deployment Runbook

End-to-end checklist for deploying `shipshape/digitalocean-deploy` to a DO App Platform app + Managed Postgres, then running the Cat 8 security probe against the live instance.

## 1. Branch contents

`shipshape/digitalocean-deploy` is branched off `shipshape/final` (the integration of Cat 1–8) and adds these deploy-readiness changes:

| Change | File | Why |
|---|---|---|
| SSM lookup gated by `SECRET_PROVIDER` | [`api/src/config/ssm.ts`](../api/src/config/ssm.ts) | Unconditional AWS SSM call crashed startup on non-AWS hosts. Now opt-in. |
| WS-004 fix (Yjs decoder crash) | [`api/src/collaboration/index.ts`](../api/src/collaboration/index.ts) | Random bytes to `/collaboration/:doc` used to crash the API process. Now closes the WS with code 1003 instead. |
| File-uploads feature gate | [`api/src/routes/files.ts`](../api/src/routes/files.ts) | `FILE_STORAGE_PROVIDER=disabled` returns 501; default in prod. |
| AI-analysis feature gate | [`api/src/services/ai-analysis.ts`](../api/src/services/ai-analysis.ts), [`api/src/routes/ai.ts`](../api/src/routes/ai.ts) | `AI_PROVIDER=disabled` returns 501 from analyze routes; `/status` still works. |
| PIV / CAIA feature gate | [`api/src/services/caia.ts`](../api/src/services/caia.ts) | `CAIA_ENABLED=true` required to enable; otherwise short-circuits before any Secrets Manager call. |
| Probe self-throttle | [`tools/security-probe.mjs`](../tools/security-probe.mjs) | `PROBE_THROTTLE_MS=700` keeps the probe under prod's 100/min API rate limit. |
| Probe env-var URLs | [`tools/security-probe.mjs`](../tools/security-probe.mjs) | `API_URL` / `WEB_URL` / `PROBE_EMAIL` / `PROBE_PASSWORD` let the probe target any host. |
| DO-specific Dockerfile | [`Dockerfile.do`](../Dockerfile.do) | Uses Docker Hub, no gov-VPN SSL workarounds. |
| DO App Platform spec | [`.do/app.yaml`](../.do/app.yaml) | One-shot app + DB config for `doctl apps create`. |

## 2. Prerequisites

- A DigitalOcean account
- `doctl` installed and authenticated (`doctl auth init`)
- A GitHub fork/clone of this repo with `shipshape/digitalocean-deploy` pushed
- 32 bytes of randomness for `SESSION_SECRET`: `openssl rand -hex 32`

## 3. Required environment variables

Set these as secrets in the App Platform config (or via `doctl apps update`):

| Var | Required | Value |
|---|---|---|
| `NODE_ENV` | yes | `production` |
| `SECRET_PROVIDER` | yes | `env` (skips AWS SSM) |
| `DATABASE_URL` | yes | DO Managed Postgres connection string (set automatically if you use the `databases:` block in `.do/app.yaml`) |
| `SESSION_SECRET` | yes | `openssl rand -hex 32` output |
| `CORS_ORIGIN` | yes | URL of the web frontend (e.g. `https://app.example.com`) |
| `PORT` | yes | `8080` (matches Dockerfile.do `EXPOSE`) |
| `FILE_STORAGE_PROVIDER` | no | `disabled` (default in prod). Set to `s3` or `spaces` only if you wire that backend up. |
| `AI_PROVIDER` | no | `disabled` (default in prod). Set to `bedrock` only with AWS credentials. |
| `CAIA_ENABLED` | no | `false` (default). PIV smart-card auth stays off. |

## 4. Deploy

Either:

```bash
# Edit .do/app.yaml: replace <your-github-org>/<your-repo> with your fork
doctl apps create --spec .do/app.yaml
```

Or in the App Platform UI: "Create App" → "From GitHub" → point at the repo + branch → DO will detect `Dockerfile.do` and `.do/app.yaml` automatically.

The first deploy takes ~5 minutes (Docker build + DB provision + migrate-on-boot). The `health_check` block in the spec means App Platform will retry if the API fails to come up within ~90 seconds.

## 5. Verify the deploy

```bash
# Replace with the URL DO assigned to your app
API_URL=https://api.<your-app>.ondigitalocean.app

curl -s $API_URL/health   # → {"status":"ok"}

# Confirm feature gates are off (these all return 501)
curl -s -o /dev/null -w "%{http_code}\n" $API_URL/api/files/upload -X POST -H "Content-Type: application/json"
# → 401 (auth first) — then after login: 501 FEATURE_DISABLED

curl -s $API_URL/api/ai/status -b "session=..."
# → {"available":false}
```

## 6. Seed the deployed DB (for graders / smoke runs)

The probe authenticates as `dev@ship.local`. You'll need to seed the deployed DB once:

```bash
# Run from your local checkout pointed at the DO database URL:
DATABASE_URL="$DO_DB_URL" pnpm --filter @ship/api db:seed
DATABASE_URL="$DO_DB_URL" node tools/seed-audit-fixture.mjs
```

This produces the same 20 users / 688 docs / etc. dataset the local audit was run against.

## 7. Run the Cat 8 security probe against DO

```bash
API_URL=https://api.<your-app>.ondigitalocean.app \
WEB_URL=https://app.<your-app>.ondigitalocean.app \
PROBE_EMAIL=dev@ship.local \
PROBE_PASSWORD='<the seeded password>' \
PROBE_THROTTLE_MS=700 \
pnpm security:audit
```

`PROBE_THROTTLE_MS=700` spaces probe HTTP calls so the run stays under the production 100/min rate limit. Without it, the probe gets 429s and reports false-positive failures.

Outputs land in `tools/security-results/probe.json` (machine-readable) and `tools/security-results/probe-latest.md` (per-run scratchpad).

Expected against the deployed instance: same FAIL/PASS pattern as the after-state captured in `tools/security-results/after.json` from local runs (HDR-004 PASS, INPUT-001 PASS, INPUT-004 PASS, WS-004 PASS, AUTH-* PASS, 10 dep CVEs FAIL).

## 8. What's still AWS-coupled and OFF on DO

By design these features return 501 unless you explicitly enable them:

- File uploads (S3)
- AI analysis (Bedrock)
- PIV smart-card auth (CAIA / Secrets Manager)

Re-enabling any of them is a separate code change — see the feature-gate files listed in section 1.
