#!/usr/bin/env node
/**
 * Bring up a deterministic local ShipShape instance and run the Cat 8 probe.
 *
 * Default path is optimized for speed:
 *   - reuses images and volumes
 *   - resets the DB schema in place
 *   - starts only postgres + api
 *   - uses API fallback for header/CSP checks
 *
 * Usage:
 *   pnpm security:audit:fresh
 *   pnpm security:audit:fresh --cleanup
 *   pnpm security:audit:fresh --rebuild
 *   pnpm security:audit:fresh --full-reset --rebuild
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
const POSTGRES_SERVICE = 'postgres';
const API_SERVICE = 'api';
const DB_NAME = 'ship_dev';
const DB_USER = 'ship';

function parseArgs() {
  const args = process.argv.slice(2);
  const timeoutIndex = args.indexOf('--timeout-ms');
  const timeoutMs =
    timeoutIndex !== -1 && args[timeoutIndex + 1]
      ? Number.parseInt(args[timeoutIndex + 1], 10)
      : 240000;

  return {
    cleanup: args.includes('--cleanup'),
    rebuild: args.includes('--rebuild'),
    fullReset: args.includes('--full-reset'),
    timeoutMs: Number.isFinite(timeoutMs) ? timeoutMs : 240000,
  };
}

function getCookieHeader(headers) {
  if (typeof headers.getSetCookie === 'function') {
    return headers
      .getSetCookie()
      .map((value) => value.split(';')[0])
      .join('; ');
  }

  const fallback = headers.get('set-cookie');
  if (!fallback) return '';

  return fallback
    .split(',')
    .map((value) => value.split(';')[0].trim())
    .join('; ');
}

function mergeCookieStrings(...cookieStrings) {
  const cookieMap = new Map();
  for (const cookieString of cookieStrings) {
    if (!cookieString) continue;
    for (const part of cookieString.split('; ')) {
      if (!part) continue;
      const [name] = part.split('=');
      if (name) cookieMap.set(name, part);
    }
  }
  return Array.from(cookieMap.values()).join('; ');
}

function run(command, args, label, options = {}) {
  console.log(`\n> ${label}`);
  const result = spawnSync(command, args, {
    cwd: ROOT,
    stdio: 'inherit',
    shell: false,
    ...options,
  });

  if (result.status !== 0) {
    throw new Error(`${label} failed with exit code ${result.status ?? 'unknown'}`);
  }
}

function runCapture(command, args, options = {}) {
  return spawnSync(command, args, {
    cwd: ROOT,
    encoding: 'utf-8',
    shell: false,
    ...options,
  });
}

async function waitFor(url, timeoutMs, label, validate) {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'No response';

  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { redirect: 'manual' });
      if (validate(res)) {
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

async function waitForPostgres(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastStatus = 'not attempted';

  while (Date.now() < deadline) {
    const result = runCapture('docker', composeArgs('exec', '-T', POSTGRES_SERVICE, 'pg_isready', '-U', DB_USER, '-d', DB_NAME));
    if (result.status === 0) {
      console.log('OK Postgres ready');
      return;
    }

    lastStatus = (result.stdout || result.stderr || '').trim() || `exit ${result.status ?? 'unknown'}`;
    await delay(1500);
  }

  throw new Error(`Postgres did not become ready within ${timeoutMs}ms (${lastStatus})`);
}

async function authenticateSeededUserOnce() {
  const csrfRes = await fetch(`${API_URL}/api/csrf-token`);
  if (!csrfRes.ok) {
    return { ok: false, status: `csrf-token HTTP ${csrfRes.status}` };
  }

  const csrfBody = await csrfRes.json();
  const csrfToken = csrfBody.token;
  const preAuthCookie = getCookieHeader(csrfRes.headers);

  const loginRes = await fetch(`${API_URL}/api/auth/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-csrf-token': csrfToken,
      ...(preAuthCookie ? { Cookie: preAuthCookie } : {}),
    },
    body: JSON.stringify({ email: PROBE_EMAIL, password: PROBE_PASSWORD }),
  });

  if (!loginRes.ok) {
    return { ok: false, status: `login HTTP ${loginRes.status}` };
  }

  const loginCookie = getCookieHeader(loginRes.headers);
  return {
    ok: true,
    cookie: mergeCookieStrings(preAuthCookie, loginCookie),
  };
}

async function waitForSeededLogin(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastStatus = 'not attempted';

  while (Date.now() < deadline) {
    try {
      const result = await authenticateSeededUserOnce();
      if (result.ok) {
        console.log(`OK Seeded probe user ready (${PROBE_EMAIL})`);
        return result.cookie;
      }
      lastStatus = result.status;
    } catch (error) {
      lastStatus = error instanceof Error ? error.message : String(error);
    }

    await delay(1500);
  }

  throw new Error(
    `Seeded probe user ${PROBE_EMAIL} was not ready within ${timeoutMs}ms (${lastStatus})`
  );
}

async function verifyWelcomeWiki(cookie, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastStatus = 'not attempted';

  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${API_URL}/api/documents?type=wiki`, {
        headers: cookie ? { Cookie: cookie } : {},
      });

      if (!res.ok) {
        lastStatus = `documents HTTP ${res.status}`;
        await delay(1500);
        continue;
      }

      const docs = await res.json();
      const found = Array.isArray(docs) && docs.some((doc) => doc?.title === 'Welcome to Ship');
      if (found) {
        console.log('OK Seeded "Welcome to Ship" wiki ready');
        return;
      }

      lastStatus = 'seed wiki not present yet';
    } catch (error) {
      lastStatus = error instanceof Error ? error.message : String(error);
    }

    await delay(1500);
  }

  throw new Error(`Seeded "Welcome to Ship" wiki was not ready within ${timeoutMs}ms (${lastStatus})`);
}

function composeArgs(...args) {
  return ['compose', '-f', COMPOSE_FILE, ...args];
}

function startPostgres(rebuild) {
  const args = ['up', '-d'];
  if (rebuild) args.push('--build');
  args.push(POSTGRES_SERVICE);
  run('docker', composeArgs(...args), 'Starting postgres');
}

function stopApiIfRunning() {
  console.log('\n> Stopping api before DB reset');
  const result = runCapture('docker', composeArgs('stop', API_SERVICE));
  if (result.status === 0) {
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    return;
  }

  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
  console.warn(`WARN Could not stop api cleanly before DB reset${output ? `: ${output}` : ''}`);
}

function resetDatabaseSchema() {
  run(
    'docker',
    composeArgs(
      'exec',
      '-T',
      POSTGRES_SERVICE,
      'psql',
      '-v',
      'ON_ERROR_STOP=1',
      '-U',
      DB_USER,
      '-d',
      DB_NAME,
      '-c',
      'DROP SCHEMA IF EXISTS public CASCADE;',
      '-c',
      `CREATE SCHEMA public AUTHORIZATION ${DB_USER};`,
      '-c',
      `GRANT ALL ON SCHEMA public TO ${DB_USER};`,
      '-c',
      'GRANT ALL ON SCHEMA public TO PUBLIC;'
    ),
    'Resetting DB schema in place'
  );
}

function startApi(rebuild) {
  const args = ['up', '-d'];
  if (rebuild) args.push('--build');
  args.push(API_SERVICE);
  run('docker', composeArgs(...args), 'Starting api');
}

function cleanupStack(fullReset) {
  if (fullReset) {
    run(
      'docker',
      composeArgs('down', '-v', '--remove-orphans'),
      'Cleaning up local stack (full reset)'
    );
    return;
  }

  run(
    'docker',
    composeArgs('down', '--remove-orphans'),
    'Cleaning up local stack'
  );
}

function fullResetStack(rebuild) {
  run(
    'docker',
    composeArgs('down', '-v', '--remove-orphans'),
    'Resetting local stack (full reset)'
  );

  const args = ['up', '-d'];
  if (rebuild) args.push('--build');
  args.push(POSTGRES_SERVICE, API_SERVICE);
  run('docker', composeArgs(...args), 'Starting fresh local stack');
}

async function main() {
  const args = parseArgs();

  run('docker', ['--version'], 'Checking Docker CLI');
  run('docker', ['compose', 'version'], 'Checking Docker Compose');

  try {
    if (args.fullReset) {
      fullResetStack(args.rebuild);
    } else {
      startPostgres(args.rebuild);
      await waitForPostgres(args.timeoutMs);
      stopApiIfRunning();
      resetDatabaseSchema();
      startApi(args.rebuild);
    }

    console.log('\nWaiting for local services...');
    if (args.fullReset) {
      await waitForPostgres(args.timeoutMs);
    }
    await waitFor(`${API_URL}/health`, args.timeoutMs, 'API', (res) => res.ok);
    const cookie = await waitForSeededLogin(args.timeoutMs);
    await verifyWelcomeWiki(cookie, args.timeoutMs);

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
      cleanupStack(args.fullReset);
    }
  }
}

main().catch((error) => {
  console.error(`\nFresh security audit failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
