#!/usr/bin/env node
/**
 * Generates the reviewer dashboard public dir from:
 *   - docs/  (all source Markdown)
 *   - tools/security-results/probe-latest.md  (or placeholder)
 *   - tools/security-results/probe.json       (or placeholder wrapped in Markdown)
 *
 * Output: reviewer-dashboard/.reviewer-public/
 */
import { cpSync, mkdirSync, existsSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..', '..');
const DOCS_DIR = join(ROOT, 'docs');
const SECURITY_RESULTS_DIR = join(ROOT, 'tools', 'security-results');
const OUT_DIR = join(__dirname, '..', '.reviewer-public');

const REGEN_NOTE = [
  '',
  'To generate it, run the Cat 8 probe from the root master checkout:',
  '',
  '```powershell',
  'pnpm security:audit:fresh',
  '```',
  '',
  'Then rebuild the reviewer dashboard from that same checkout to include the probe results.',
].join('\n');

mkdirSync(OUT_DIR, { recursive: true });

// Copy all docs
cpSync(DOCS_DIR, OUT_DIR, { recursive: true });

// Probe report
const probeMdPath = join(SECURITY_RESULTS_DIR, 'probe-latest.md');
if (existsSync(probeMdPath)) {
  writeFileSync(join(OUT_DIR, 'probe-latest-report.md'), readFileSync(probeMdPath, 'utf-8'));
  console.log('  probe-latest-report.md  ✓ (from probe-latest.md)');
} else {
  writeFileSync(
    join(OUT_DIR, 'probe-latest-report.md'),
    `# Probe Report\n\nNo probe output found in this checkout.${REGEN_NOTE}\n`
  );
  console.log('  probe-latest-report.md  ⚠ (placeholder — probe-latest.md not present)');
}

// Probe JSON wrapped in Markdown
const probeJsonPath = join(SECURITY_RESULTS_DIR, 'probe.json');
if (existsSync(probeJsonPath)) {
  const pretty = JSON.stringify(JSON.parse(readFileSync(probeJsonPath, 'utf-8')), null, 2);
  writeFileSync(
    join(OUT_DIR, 'probe-results-json.md'),
    `# Probe Results (JSON)\n\nMachine-readable output from the latest Cat 8 probe run.\n\n\`\`\`json\n${pretty}\n\`\`\`\n`
  );
  console.log('  probe-results-json.md   ✓ (from probe.json)');
} else {
  writeFileSync(
    join(OUT_DIR, 'probe-results-json.md'),
    `# Probe Results (JSON)\n\nNo probe JSON output found in this checkout.${REGEN_NOTE}\n`
  );
  console.log('  probe-results-json.md   ⚠ (placeholder — probe.json not present)');
}

console.log(`\nReviewer public dir ready: ${OUT_DIR}`);
