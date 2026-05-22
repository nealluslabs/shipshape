/**
 * Strip redundant `req.<authField>!` non-null assertions across api/src/.
 *
 * Now that the global Express Request augmentation declares these fields as
 * required, the `!` is redundant. This script does a careful find/replace —
 * only inside .ts files under api/src/, only for the exact session/auth
 * field names that authMiddleware populates.
 */
import { readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..');

function listProductionFiles() {
  const out = execSync('git ls-files "api/src/**/*.ts"', { cwd: REPO, encoding: 'utf-8' });
  return out
    .split(/\r?\n/)
    .filter(Boolean)
    .filter(p => !p.includes('/__tests__/'))
    .filter(p => !p.endsWith('.test.ts'))
    .filter(p => !p.endsWith('.d.ts'));
}

const FIELDS = ['sessionId', 'userId', 'workspaceId', 'isSuperAdmin', 'isApiToken'];

let totalChanges = 0;
let filesChanged = 0;

for (const file of listProductionFiles()) {
  const abs = join(REPO, file);
  const src = readFileSync(abs, 'utf-8');
  let out = src;
  let fileChanges = 0;
  for (const field of FIELDS) {
    // Match req.<field>! — the ! is the redundant non-null assertion
    const re = new RegExp(`\\breq\\.${field}!`, 'g');
    const matches = out.match(re);
    if (matches) {
      fileChanges += matches.length;
      out = out.replace(re, `req.${field}`);
    }
  }
  if (fileChanges > 0) {
    writeFileSync(abs, out);
    console.log(`  ${file}: ${fileChanges} replacements`);
    totalChanges += fileChanges;
    filesChanged++;
  }
}

console.log(`\nTotal: ${totalChanges} replacements across ${filesChanged} files`);
