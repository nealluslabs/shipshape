import { chromium } from '@playwright/test';
import lighthouse from 'lighthouse';
import { spawn } from 'child_process';

const BASE_URL = 'http://localhost:5173';
const API_URL  = 'http://localhost:3000';
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const DEBUGGING_PORT = 9223;   // different from 9222 to avoid conflicts
const EMAIL = 'dev@ship.local';
const PASSWORD = 'admin123';

const PAGES = [
  { name: 'Login',    path: '/login' },
  { name: 'My Week',  path: '/my-week' },
  { name: 'Docs',     path: '/docs' },
  { name: 'Issues',   path: '/issues' },
  { name: 'Programs', path: '/programs' },
  { name: 'Projects', path: '/projects' },
];

function printSection(title) {
  console.log(`\n${'='.repeat(60)}`);
  console.log(title);
  console.log('='.repeat(60));
}

// Step 1: use Playwright (system Chrome, no debug port) to log in and extract cookies
async function getSessionCookies() {
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
  });
  const context = await browser.newContext();
  const page = await context.newPage();

  await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForTimeout(1500);

  const currentUrl = page.url();
  if (!currentUrl.includes('/login')) {
    // Already redirected — grab cookies directly
    console.log('✅ Session already active');
  } else {
    await page.waitForSelector('input[type="email"], input[name="email"]', { timeout: 10000 });
    await page.fill('input[type="email"], input[name="email"]', EMAIL);
    await page.fill('input[type="password"], input[name="password"]', PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForURL(url => !url.toString().includes('/login'), { timeout: 15000 });
    console.log('✅ Logged in as', EMAIL);
  }

  // Collect all cookies from both origins
  const allCookies = await context.cookies([BASE_URL, API_URL]);
  const cookieHeader = allCookies.map(c => `${c.name}=${c.value}`).join('; ');

  await browser.close();
  return cookieHeader;
}

// Step 2: spawn Chrome with remote debugging for Lighthouse
function spawnChrome() {
  return new Promise((resolve) => {
    const proc = spawn(CHROME_PATH, [
      `--remote-debugging-port=${DEBUGGING_PORT}`,
      '--headless',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-gpu',
      'about:blank',
    ], { detached: true, stdio: 'ignore' });
    proc.unref();
    setTimeout(() => resolve(proc), 3000);
  });
}

async function runLighthouse(path, cookieHeader) {
  const result = await lighthouse(`${BASE_URL}${path}`, {
    port: DEBUGGING_PORT,
    onlyCategories: ['accessibility'],
    formFactor: 'desktop',
    screenEmulation: { disabled: true },
    logLevel: 'silent',
    extraHeaders: { Cookie: cookieHeader },
  });
  return result.lhr;
}

async function main() {
  console.log('Getting session cookies...');
  const cookieHeader = await getSessionCookies();
  console.log(`Cookies captured (${cookieHeader.split(';').length} cookies)`);

  console.log('\nSpawning Chrome for Lighthouse...');
  const chromeProc = await spawnChrome();

  const results = [];

  for (const { name, path } of PAGES) {
    printSection(`${name} (${path})`);
    try {
      const lhr = await runLighthouse(path, cookieHeader);
      const score = Math.round(lhr.categories.accessibility.score * 100);
      const allAudits = lhr.categories.accessibility.auditRefs
        .map(ref => lhr.audits[ref.id])
        .filter(a => a.score !== null && a.score < 1);

      const failing  = allAudits.filter(a => a.score === 0);
      const warnings = allAudits.filter(a => a.score > 0 && a.score < 1);

      console.log(`\nScore   : ${score}/100`);
      console.log(`Failing : ${failing.length}`);
      console.log(`Warnings: ${warnings.length}`);

      if (failing.length > 0) {
        console.log('\nFailing audits:');
        for (const a of failing) {
          const count = a.details?.items?.length ?? '?';
          console.log(`  ✗ [${a.id}] ${a.title} — ${count} element(s)`);
          if (a.details?.items) {
            for (const item of a.details.items.slice(0, 2)) {
              if (item.node?.snippet) console.log(`      ${item.node.snippet.slice(0, 90)}`);
            }
          }
        }
      }

      results.push({ name, score, failing: failing.length, warnings: warnings.length });
    } catch (err) {
      console.log(`  ERROR: ${err.message}`);
      results.push({ name, score: 'ERR', failing: '?', warnings: '?' });
    }
  }

  try { chromeProc.kill(); } catch (_) {}

  printSection('SUMMARY TABLE');
  console.log(`\n${'Page'.padEnd(12)} | ${'Score'.padEnd(7)} | ${'Failing'.padEnd(8)} | Warnings`);
  console.log('-'.repeat(46));
  for (const r of results) {
    console.log(`${r.name.padEnd(12)} | ${String(r.score).padEnd(7)} | ${String(r.failing).padEnd(8)} | ${r.warnings}`);
  }
  console.log('\n✅ Lighthouse audit complete');
}

main().catch(err => {
  console.error('Audit failed:', err.message);
  process.exit(1);
});
