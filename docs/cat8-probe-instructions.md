# Running the Cat 8 Security Probe

This document describes the reviewer-friendly way to run the Cat 8 security probe from the CLI.

## Prerequisites

- Node.js and `pnpm` installed
- Docker installed and running
- Repo cloned from `https://labs.gauntletai.com/deaniwuchukwu/shipshape.git`
- Checkout on the `shipshape/cat8-security-audit` branch or a branch that includes this Cat 8 work

## Primary grader flow: fresh local instance

From the repo root:

```powershell
Set-Location "C:\path\to\shipshape"
pnpm install
pnpm security:audit:fresh
```

What this does:

- resets the local Docker stack to a fresh state
- starts the local API, web app, and PostgreSQL services
- waits for the app to become reachable
- verifies the seeded probe user exists
- runs the Cat 8 probe against `http://localhost:3000` and `http://localhost:5173`

## Secondary flow: already running target

If the app is already running and you want to probe that target directly, use the lower-level command:

```powershell
pnpm security:audit
```

Optional target overrides:

```powershell
$env:API_URL="http://107.170.33.89"
$env:WEB_URL="http://107.170.33.89"
$env:PROBE_EMAIL="dev@ship.local"
$env:PROBE_PASSWORD="admin123"
$env:PROBE_THROTTLE_MS="700"
pnpm security:audit
```

## Outputs

| Output | Location |
|--------|----------|
| Human-readable report | `tools/security-results/probe-latest.md` |
| Machine-readable result | `tools/security-results/probe.json` |

The probe overwrites those two files on each run. It does not overwrite the curated Cat 8 audit docs.

## Expected result pattern

- application security checks should pass
- `WS-004` should pass on the fixed build
- remaining failures should be dependency CVE findings only

## Notes

- `pnpm security:audit:fresh` leaves the local Docker stack running by default so the reviewer can inspect it after the run
- to tear the stack down afterward, run:

```powershell
pnpm docker:clean
```
