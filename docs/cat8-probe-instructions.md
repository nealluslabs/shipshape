# Running the Cat 8 Security Probe

**Prerequisites:** Node.js and pnpm installed, repo cloned from `https://labs.gauntletai.com/deaniwuchukwu/shipshape.git`

## 1. Navigate to the repo root

```powershell
Set-Location "C:\path\to\shipshape"
```

## 2. Install dependencies (if not already done)

```powershell
pnpm install
```

## 3. Set environment variables and run

```powershell
$env:API_URL="http://107.170.33.89"
$env:WEB_URL="http://107.170.33.89"
$env:PROBE_EMAIL="dev@ship.local"
$env:PROBE_PASSWORD="admin123"
$env:PROBE_THROTTLE_MS="700"
pnpm security:audit
```

## 4. Results

| Output | Location |
|--------|----------|
| Human-readable report | `tools/security-results/probe-latest.md` |
| Machine-readable result | `tools/security-results/probe.json` |

**Expected outcome:** 10 dependency CVE failures (known third-party issues), all application security checks pass. WS-004 shows PASS on the live deployment.

> **Note:** `PROBE_THROTTLE_MS=700` is required — without it the probe hits the API rate limit (100 req/min) and reports false-positive failures.
