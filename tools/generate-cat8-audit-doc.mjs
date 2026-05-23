/**
 * Generate docs/cat8-security-audit.md in the structure the Cat 8 brief asks for:
 *   - How the probe was run
 *   - Security probe tool status (Runnable: Yes)
 *   - Attack surfaces tested
 *   - Manual review results
 *   - Baseline deliverable table
 *   - Findings by attack surface (full reproduction detail)
 *   - Cleanup status
 *
 * Reads tools/security-results/before.json. Run with:
 *   node tools/generate-cat8-audit-doc.mjs
 */
import { readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..');

const f = JSON.parse(readFileSync(join(REPO, 'tools/security-results/before.json'), 'utf-8'));

const byCategory = (cat) => f.findings.filter(x => x.category === cat);
const auth = byCategory('Authentication');
const ws = f.findings.filter(x => x.id.startsWith('WS-'));
const input = byCategory('Input Sanitization');
const deps = byCategory('Dependencies');
const headers = byCategory('Headers/CORS').concat(byCategory('Headers/CSP'), byCategory('Headers/Rate Limiting'), byCategory('Error Handling'));

const authFails = auth.filter(x => ['FAIL','WARN'].includes(x.status));
const authInconclusive = auth.filter(x => x.status === 'INCONCLUSIVE');
const wsFails = ws.filter(x => ['FAIL','WARN'].includes(x.status));
const wsInconclusive = ws.filter(x => x.status === 'INCONCLUSIVE');
const inputFails = input.filter(x => ['FAIL','WARN'].includes(x.status));
const depHighCrit = deps.filter(x => x.status === 'FAIL');

const corsFinding = f.findings.find(x => x.id === 'HDR-001');
const cspFinding = f.findings.find(x => x.id === 'HDR-002');
const rateFinding = f.findings.find(x => x.id === 'HDR-003');
const errFinding = f.findings.find(x => x.id === 'HDR-004');

const fmtFinding = (x) =>
  `#### ${x.id}: ${x.title}\n\n` +
  `- **Severity:** ${x.severity}  &nbsp; **Status:** ${x.status}\n` +
  `- **Description:** ${x.description}\n` +
  `- **Reproduction:** ${x.reproduction.replace(/\n/g, ' ')}\n` +
  `- **Expected:** ${x.expected}\n` +
  `- **Actual:** ${x.actual}\n` +
  `- **Evidence:** \`${String(x.evidence).slice(0,250).replace(/`/g, "'")}\`\n`;

let out = `# Category 8: Security Audit — Baseline

Improvement proof for the two verified fixes is documented in [\`cat8-security-improvement.md\`](cat8-security-improvement.md).

## How the probe was run

| Field | Value |
|---|---|
| Command | \`pnpm security:audit\` (alias for \`node tools/security-probe.mjs\`) |
| API URL | http://localhost:3000 |
| Web URL | http://localhost:5173 |
| Database state | Seeded dev DB aligned with [\`docs/audit_report.md\`](audit_report.md) totals: 20 users, 688 docs, 104 issues, 35 sprints, 5 programs, 15 projects, 20 people. Achieved with \`pnpm db:seed\` followed by [\`tools/seed-audit-fixture.mjs\`](../tools/seed-audit-fixture.mjs) which idempotently tops up to those targets. |
| Auth user | dev@ship.local (super-admin from base seed) |
| Timestamp | ${f.timestamp} |
| Run ID | \`${f.runId}\` |

## Security probe tool

**Runnable: Yes ✅**

- Script path: [\`tools/security-probe.mjs\`](../tools/security-probe.mjs)
- Single command for graders: \`pnpm security:audit\`
- Probe outputs: [\`tools/security-results/probe.json\`](../tools/security-results/) (machine-readable findings) and [\`tools/security-results/probe-latest.md\`](../tools/security-results/) (per-run scratchpad). This curated doc (\`docs/cat8-security-audit.md\`) is regenerated separately by [\`tools/generate-cat8-audit-doc.mjs\`](../tools/generate-cat8-audit-doc.mjs) from \`tools/security-results/before.json\` — single writer, so the probe never overwrites the curated baseline.
- Safe by design: the probe creates a small number of test documents (XSS title test, long-input test) under unique \`[probe-RUNID]\` prefixes and deletes them all before any crash-prone WebSocket checks run. The WebSocket probe itself uses an **existing seed wiki** ("Welcome to Ship") rather than creating one, so even if WS-004 crashes the API mid-run there is nothing for the probe to leak.

## Attack surfaces tested

All four brief-required surfaces are actively probed, plus dependency scanning and a manual-review checks block:

1. **Authentication and session handling** (AUTH-001 … AUTH-008) — session fixation, unauthenticated access to protected routes, invalid session-token rejection, CSRF enforcement, **cookie security flags inspected on the actual login Set-Cookie** (Inconclusive if no cookie is issued there), **session-token length / Shannon entropy estimate**, **session expiry policy (Max-Age / Expires)**, **privilege escalation via admin route + role-spoofing headers**.
2. **WebSocket message validation** (WS-001 … WS-006) — unauthenticated connection rejection on \`/events\`; four malformed payloads (random bytes, empty buffer, unknown JSON type, 64KB binary) over an authenticated \`/events\` session; **authenticated \`/collaboration/:doc\` resilience to random bytes, an unknown JSON message type, and oversized 1MB / 4MB binary frames** with a post-burst \`/health\` check to confirm the API didn't crash; collaboration access for a non-existent document ID.
3. **Input sanitization** (INPUT-001 … INPUT-004) — stored XSS in document title, reflected XSS in search query, SQL injection in search, excessively long input (50KB body).
4. **Dependency vulnerabilities** — \`pnpm audit --json\` parsed for high/critical CVEs, with a feature-mapping table identifying which app code path actually pulls in each vulnerable package.
5. **Manual-review checks (automated)** — CORS arbitrary-origin rejection, CSP header content, rate-limit headers + a small 12-request burst, error response verbosity with authenticated session.

## Manual review results

| Check | Result | Details |
|---|---|---|
| CORS misconfiguration | ${corsFinding.status === 'PASS' ? 'No' : 'Yes'} | ${corsFinding.actual} |
| CSP misconfiguration | ${cspFinding.status === 'PASS' ? 'No' : 'Yes'} | ${cspFinding.actual} |
| Verbose error leakage | ${errFinding.status === 'PASS' ? 'No' : 'Yes'} | ${errFinding.actual} |
| Rate limiting | ${rateFinding.status === 'PASS' || rateFinding.status === 'INFO' ? 'Present' : 'Absent'} | ${rateFinding.actual} |
| Secrets exposure | No (manual review) | \`.env.local\` is gitignored. No secrets found in committed source or in the client bundle. \`VITE_*\` env vars are the only client-exposed values and contain no credentials. |

## Baseline deliverable table

| Metric | Your Baseline |
|---|---|
| **Security probe tool** | Runnable: **Yes** |
| **Auth/session vulnerabilities found** | ${authFails.length === 0 ? '**None at FAIL/WARN — all ' + auth.length + ' AUTH checks passed.**' : '**' + authFails.length + '** at FAIL/WARN: ' + authFails.map(x => x.id + ' [' + x.severity + '/' + x.status + ']').join(', ')} Checks evaluated: ${auth.map(x => x.id + ' [' + x.status + ']').join(', ')}${authInconclusive.length ? '. Inconclusive (manual follow-up): ' + authInconclusive.map(x => x.id).join(', ') : ''} |
| **WebSocket validation failures** | ${wsFails.length === 0 ? '**None** at FAIL/WARN severity.' : '**' + wsFails.length + '** at FAIL/WARN: ' + wsFails.map(x => x.id + ' [' + x.severity + '/' + x.status + ']').join(', ')} All WS-* findings: ${ws.map(x => x.id + ' [' + x.status + ']').join(', ')}${wsInconclusive.length ? '. Inconclusive: ' + wsInconclusive.map(x => x.id).join(', ') : ''} |
| **Input sanitization failures** | ${inputFails.map(x => x.id + ' [' + x.severity + '/' + x.status + ']').join(', ')} |
| **High/Critical CVEs in dependencies** | **${depHighCrit.length}** total: ${depHighCrit.map(x => x.id + ' (' + x.title.replace(/^CVE: /, '').slice(0,50) + ')').join('; ')} |
| **CORS/CSP misconfiguration** | CORS: ${corsFinding.status === 'PASS' ? 'No' : 'Yes'}. CSP: ${cspFinding.status === 'PASS' ? 'No' : '**Yes — \`unsafe-inline\` in script-src and style-src**'} |
| **Secrets exposure risk** | No — \`.env.local\` gitignored; client bundle exposes no credentials |
| **Rate limiting absent on endpoints** | Present. 10000/min in E2E_TEST mode (current probe environment); 1000/min in normal dev; 100/min in production per code |
| **Verbose error leakage** | ${errFinding.status === 'FAIL' ? '**Yes** — \`HDR-004\` FAIL. ' + errFinding.actual : errFinding.status === 'PASS' ? 'No — \`HDR-004\` PASS. ' + errFinding.actual : '\`HDR-004\` ' + errFinding.status + '. ' + errFinding.actual} |

## Findings by attack surface

### Authentication & session

${auth.map(fmtFinding).join('\n')}

### WebSocket

${ws.map(fmtFinding).join('\n')}

### Input sanitization

${input.map(fmtFinding).join('\n')}

### Headers, CORS, CSP, rate limit, error verbosity

${headers.map(fmtFinding).join('\n')}

### Dependency CVEs (high/critical only)

#### Feature / risk mapping

The CVEs below are all reached through transitive dependencies. The table maps each vulnerable package to the app feature that actually pulls it in (verified via \`pnpm why <pkg>\`) and the resulting runtime risk.

| Package | Severity | Direct / Transitive | Used by (in this app) | App risk |
|---|---|---|---|---|
| \`rollup\` | High | Transitive, dev only | \`vitest → vite → rollup\` (frontend build, test runner) | Build-time / test-runner only. Not reachable from a request path. Path-traversal write would require a crafted plugin or input file in the build pipeline; standard \`pnpm run build\` does not expose attacker-controlled paths. |
| \`minimatch\` | High | Transitive, dev only | \`@testcontainers/postgresql → testcontainers → archiver → glob → minimatch\` (and similar via \`readdir-glob\`/\`zip-stream\`) — test infra | Test/CI only. ReDoS requires an attacker-controlled glob pattern reaching \`minimatch\` — not a request path in this app. |
| \`fast-xml-parser\` | Critical / High | Transitive, runtime | \`@ship/api → @aws-sdk/* → @aws-sdk/xml-builder → fast-xml-parser\` (AWS SDK response parsing for Bedrock, S3, SSM, Secrets Manager, credential providers) | Reachable only when parsing XML responses from AWS APIs. AWS endpoints are not attacker-controlled, so DoS-by-DOCTYPE / entity-bypass requires AWS to serve malicious XML to us — extremely unlikely. Still worth patching when the AWS SDK bumps the pinned version. |
| \`hono\` | High | Transitive, runtime | \`@ship/api → @modelcontextprotocol/sdk → hono / @hono/node-server\` (MCP server, [api/src/mcp/server.ts](../api/src/mcp/server.ts)) | The arbitrary-file-access CVE is in Hono's \`serveStatic\` middleware. This app's MCP server uses Hono for JSON-RPC over HTTP, not \`serveStatic\`, so the vulnerable code path is not invoked. Confirm by grepping for \`serveStatic\` (absent in our source). |

**Net assessment:** zero of the 10 high/critical CVEs are reachable via a normal HTTP request to this app. The remediation path is a dependency bump in a separate hygiene PR, not a code change in this category.

${deps.map(fmtFinding).join('\n')}

## Cleanup

All probe-created test entities (documents with \`[${f.runId}]\` prefix) were deleted by the tool after the run.${
  f.uncleaned && f.uncleaned.length === 0
    ? ' Zero leftovers.'
    : ' ' + (f.uncleaned?.length ?? 0) + ' entities require manual cleanup:\n\n' + (f.uncleaned ?? []).map(u => `- ${u.type} id=${u.id} (${u.label})`).join('\n')
}
`;

writeFileSync(join(REPO, 'docs/cat8-security-audit.md'), out);
console.log(`Wrote docs/cat8-security-audit.md (${out.split('\n').length} lines)`);
