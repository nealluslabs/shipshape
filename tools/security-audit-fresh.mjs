#!/usr/bin/env node
/**
 * Bring up a fresh local ShipShape instance and run the Cat 8 probe against it.
 *
 * Intended reviewer/grader flow:
 *   pnpm security:audit:fresh
 *
 * Optional flags:
 *   --cleanup                  Tear the local Docker stack down after the probe
 *   --timeout-ms <ms>          Override readiness timeout (default 240000)
 */
import { spawnSync } from 'child_process';
import { setTimeout as delay } from 'timers/promises';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const COMPOSE_FILE = 'docker-compose.local.yml';
const API_URL = 'http://localhost:3000';
const WEB_URL = 'http://localhost:5173';
const PROBE_EMAIL = 'dev@ship.local';
const PROBE_PASSWORD = 'admin123';

function getCookieHeader(headers) {
  if (typeof headers.getSetCookie === 'function') {
    return headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
  }
  const fallback = headers.get('set-cookie');
  return fallback ? fallback.split(',').map((value) => value.split(';')[0].trim()).join('; ') : '';
}

function parseArgs() {
  const args = process.argv.slice(2);
  const timeoutIndex = args.indexOf('--timeout-ms');
  const timeoutMs =
    timeoutIndex !== -1 && args[timeoutIndex + 1]
      ? Number.parseInt(args[timeoutIndex + 1], 10)
      : 240000;
  return {
    cleanup: args.includes('--cleanup'),
    timeoutMs: Number.isFinite(timeoutMs) ? timeoutMs : 240000,
  };
}

function run(command, args, label, options = {}) {
  console.log(`\n> ${label}`);
  const result = spawnSync(command, args, {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    ...options,
  });
  if (result.status !== 0) {
    throw new Error(`${label} failed with exit code ${result.status ?? 'unknown'}`);
  }
}

async function waitFor(url, timeoutMs, label, validate) {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'No response';

  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { redirect: 'manual' });
      const ok = validate(res);
      if (ok) {
        console.log(`OK ${label} ready`);
        return;
      }
      lastError = `${label} returned HTTP ${res.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await delay(2000);
  }

  throw new Error(`${label} did not become ready within ${timeoutMs}ms (${lastError})`);
}

async function verifySeededLogin(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastStatus = 'not attempted';

  while (Date.now() < deadline) {
    try {
      const csrfRes = await fetch(`${API_URL}/api/csrf-token`);
      if (!csrfRes.ok) {
        lastStatus = `csrf-token HTTP ${csrfRes.status}`;
        await delay(1500);
        continue;
      }

      const csrfBody = await csrfRes.json();
      const csrfToken = csrfBody.token;
      const cookie = getCookieHeader(csrfRes.headers);

      const loginRes = await fetch(`${API_URL}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-csrf-token': csrfToken,
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body: JSON.stringify({ email: PROBE_EMAIL, password: PROBE_PASSWORD }),
      });

      if (loginRes.ok) {
        console.log(`OK Seeded probe user ready (${PROBE_EMAIL})`);
        return;
      }

      lastStatus = `login HTTP ${loginRes.status}`;
    } catch (error) {
      lastStatus = error instanceof Error ? error.message : String(error);
    }

    await delay(1500);
  }

  throw new Error(
    `Seeded probe user ${PROBE_EMAIL} was not ready within ${timeoutMs}ms (${lastStatus})`
  );
}

async function main() {
  const args = parseArgs();
  const composeArgs = ['compose', '-f', COMPOSE_FILE];

  run('docker', ['--version'], 'Checking Docker CLI');
  run('docker', ['compose', 'version'], 'Checking Docker Compose');

  try {
    run('docker', [...composeArgs, 'down', '-v', '--remove-orphans'], 'Resetting local stack');
    run('docker', [...composeArgs, 'up', '-d', '--build'], 'Starting fresh local stack');

    console.log('\nWaiting for local services...');
    await waitFor(`${API_URL}/health`, args.timeoutMs, 'API', (res) => res.ok);
    await waitFor(WEB_URL, args.timeoutMs, 'Web', (res) => res.ok || res.status === 304);
    await verifySeededLogin(args.timeoutMs);

    run(
      'node',
      [
        'tools/security-probe.mjs',
        '--api-url',
        API_URL,
        '--web-url',
        WEB_URL,
        '--email',
        PROBE_EMAIL,
        '--password',
        PROBE_PASSWORD,
      ],
      'Running Cat 8 security probe'
    );
  } finally {
    if (args.cleanup) {
      run('docker', [...composeArgs, 'down', '-v', '--remove-orphans'], 'Cleaning up local stack');
    }
  }
}

main().catch((error) => {
  console.error(`\nFresh security audit failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
