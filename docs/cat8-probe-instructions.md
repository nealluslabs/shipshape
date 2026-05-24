# Running the Cat 8 Security Probe

This document describes the way to run the Cat 8 security probe from the CLI.

## Prerequisites

- Node.js and `pnpm` installed
- Docker installed and running
- Repo cloned from `https://labs.gauntletai.com/deaniwuchukwu/shipshape.git`
- Checkout on the `master` branch


From the repo root:

```powershell
Set-Location "C:\path\to\shipshape"
pnpm install
pnpm security:audit:fresh
```

If you want the reviewer dashboard to show the current probe outputs, run the probe from this root `master` checkout. The reviewer dashboard build reads `tools/security-results/probe.json` and `tools/security-results/probe-latest.md` from this checkout when it generates the static dashboard content.

What this does:

- reuses the local Docker images and volumes by default for speed
- starts an API-first local stack (`postgres` + `api`)
- resets the `ship_dev` database to a deterministic seeded state in place
- waits for the seeded probe user and seeded `Welcome to Ship` wiki to be ready
- runs the Cat 8 probe against the local API and lets the probe fall back from `http://localhost:5173` to the API host for header/CSP checks when no local web container is running

This keeps the flow to one command without paying the full rebuild + volume-destroy cost on every rerun.

## Optional flags for the fresh runner

```powershell
pnpm security:audit:fresh --cleanup
pnpm security:audit:fresh --rebuild
pnpm security:audit:fresh --full-reset
pnpm security:audit:fresh --full-reset --rebuild
pnpm security:audit:fresh --timeout-ms 300000
```

Meaning:

- `--cleanup`
  - stop the local Docker stack after the probe finishes
- `--rebuild`
  - force Docker to rebuild before startup
- `--full-reset`
  - use the slower destructive reset path (`down -v --remove-orphans`) instead of the fast in-place DB reset
- `--timeout-ms`
  - extend the startup/readiness timeout if the machine is slow

## Secondary flow: already running target

If the app is already running and you want to probe that target directly, use the lower-level command:

```powershell
$env:API_URL="http://107.170.33.89"
$env:WEB_URL="http://107.170.33.89"
$env:PROBE_EMAIL="dev@ship.local"
$env:PROBE_PASSWORD="admin123"
$env:PROBE_THROTTLE_MS="700"
pnpm security:audit
```

> **Note:** `PROBE_THROTTLE_MS=700` is required when probing the live Droplet — without it the probe hits the API rate limit (100 req/min) and reports false-positive failures.

## Outputs

| Output | Location |
|--------|----------|
| Human-readable report | `tools/security-results/probe-latest.md` |
| Machine-readable result | `tools/security-results/probe.json` |

The probe overwrites those two files on each run. It does not overwrite the curated Cat 8 audit docs.

If you ran the probe from another checkout, such as `shipshape-worktrees/cat8-security-audit`, those generated files will not automatically appear in the reviewer dashboard. Copy them into this root checkout or rerun the probe from here before rebuilding the dashboard.

## Expected result pattern

- the authentication and session checks should pass
- the dependency CVE findings will remain until the affected packages are upgraded
- `WS-004` remains a known malformed-collaboration-payload resilience failure in the local fresh-instance run
- the generated JSON and Markdown reports include severity, reproduction steps, evidence, and dependency-to-feature mapping

## Notes

- `pnpm security:audit:fresh` is the fast fresh-instance reviewer path
- it does not start the local web container; the probe tries `http://localhost:5173` first and then falls back to the API host for CSP/header checks
- it leaves the local Docker stack running by default so the reviewer can inspect it after the run
- after the probe output changes, rebuild the reviewer dashboard from this root checkout so `probe-report` and `probe-results-json` refresh in the `:8081` site
- to tear the stack down afterward, run:

```powershell
pnpm docker:clean
```
