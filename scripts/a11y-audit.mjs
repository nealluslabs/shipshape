import { chromium } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const BASE_URL = 'http://localhost:5173';
const API_URL = 'http://localhost:3000';
const EMAIL = 'dev@ship.local';
const PASSWORD = 'admin123';

const PAGES = [
  { name: 'Login', path: '/login', requiresAuth: false },
  { name: 'My Week', path: '/my-week', requiresAuth: true },
  { name: 'Docs', path: '/docs', requiresAuth: true },
  { name: 'Issues', path: '/issues', requiresAuth: true },
  { name: 'Programs', path: '/programs', requiresAuth: true },
  { name: 'Projects', path: '/projects', requiresAuth: true },
];

function printSection(title) {
  console.log(`\n${'='.repeat(60)}`);
  console.log(title);
  console.log('='.repeat(60));
}

async function login(page) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle', timeout: 15000 });

  await page.fill('input[type="email"], input[name="email"]', EMAIL);
  await page.fill('input[type="password"], input[name="password"]', PASSWORD);
  await page.click('button[type="submit"]');

  // Wait for redirect away from login
  await page.waitForURL(url => !url.toString().includes('/login'), { timeout: 15000 });

  console.log('✅ Logged in as', EMAIL);
}

async function auditPage(page, name, path) {
  const url = `${BASE_URL}${path}`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });

  // Wait for React to render — look for main content landmarks
  await page.waitForSelector('main, [role="main"], #root > *', { timeout: 15000 });

  // Extra settle time for dynamic content
  await page.waitForTimeout(2500);

  const currentUrl = page.url();
  console.log(`  URL after load: ${currentUrl}`);

  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'section508'])
    .analyze();

  const byImpact = {
    critical: results.violations.filter(v => v.impact === 'critical'),
    serious:  results.violations.filter(v => v.impact === 'serious'),
    moderate: results.violations.filter(v => v.impact === 'moderate'),
    minor:    results.violations.filter(v => v.impact === 'minor'),
  };

  const contrastViolations = results.violations.filter(v => v.id === 'color-contrast');
  const ariaViolations = results.violations.filter(v => v.id.startsWith('aria-'));

  printSection(`${name} (${path})`);

  console.log(`\nSummary:`);
  console.log(`  Critical : ${byImpact.critical.length}`);
  console.log(`  Serious  : ${byImpact.serious.length}`);
  console.log(`  Moderate : ${byImpact.moderate.length}`);
  console.log(`  Minor    : ${byImpact.minor.length}`);
  console.log(`  Total    : ${results.violations.length}`);
  console.log(`  Passes   : ${results.passes.length}`);

  if (results.violations.length > 0) {
    console.log(`\nViolations:`);
    for (const v of results.violations) {
      console.log(`\n  [${(v.impact || 'unknown').toUpperCase()}] ${v.id}`);
      console.log(`  Rule: ${v.description}`);
      console.log(`  WCAG: ${v.tags.filter(t => t.startsWith('wcag')).join(', ')}`);
      console.log(`  Elements affected: ${v.nodes.length}`);
      for (const node of v.nodes.slice(0, 3)) {
        console.log(`    - ${node.target.join(' > ')}`);
        if (node.any.length > 0) {
          console.log(`      Fix: ${node.any[0].message}`);
        }
      }
      if (v.nodes.length > 3) {
        console.log(`    ... and ${v.nodes.length - 3} more`);
      }
    }
  }

  return {
    name,
    path,
    critical: byImpact.critical.length,
    serious: byImpact.serious.length,
    moderate: byImpact.moderate.length,
    minor: byImpact.minor.length,
    total: results.violations.length,
    contrastElements: contrastViolations.reduce((sum, v) => sum + v.nodes.length, 0),
    ariaViolations: ariaViolations.length,
    passes: results.passes.length,
  };
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  });
  const context = await browser.newContext();
  const page = await context.newPage();

  try {
    await login(page);

    const summaries = [];

    for (const { name, path, requiresAuth } of PAGES) {
      if (!requiresAuth) {
        // Use a fresh context for public pages so auth doesn't interfere
        const pubPage = await context.newPage();
        try {
          const result = await auditPage(pubPage, name, path);
          summaries.push(result);
        } finally {
          await pubPage.close();
        }
      } else {
        const result = await auditPage(page, name, path);
        summaries.push(result);
      }
    }

    // Final summary table
    printSection('SUMMARY TABLE');
    console.log(`\n${'Page'.padEnd(12)} | ${'Crit'.padEnd(5)} | ${'Serious'.padEnd(7)} | ${'Moderate'.padEnd(8)} | ${'Minor'.padEnd(5)} | ${'Total'.padEnd(5)} | ${'Contrast'.padEnd(8)} | ARIA`);
    console.log('-'.repeat(80));
    let totalCrit = 0, totalSerious = 0, totalModerate = 0, totalMinor = 0, totalContrast = 0;
    for (const s of summaries) {
      totalCrit      += s.critical;
      totalSerious   += s.serious;
      totalModerate  += s.moderate;
      totalMinor     += s.minor;
      totalContrast  += s.contrastElements;
      console.log(
        `${s.name.padEnd(12)} | ${String(s.critical).padEnd(5)} | ${String(s.serious).padEnd(7)} | ${String(s.moderate).padEnd(8)} | ${String(s.minor).padEnd(5)} | ${String(s.total).padEnd(5)} | ${String(s.contrastElements).padEnd(8)} | ${s.ariaViolations}`
      );
    }
    console.log('-'.repeat(80));
    console.log(`${'TOTALS'.padEnd(12)} | ${String(totalCrit).padEnd(5)} | ${String(totalSerious).padEnd(7)} | ${String(totalModerate).padEnd(8)} | ${String(totalMinor).padEnd(5)} | | ${String(totalContrast).padEnd(8)} |`);

    console.log('\n✅ Audit complete\n');
  } finally {
    await browser.close();
  }
}

main().catch(err => {
  console.error('Audit failed:', err);
  process.exit(1);
});
