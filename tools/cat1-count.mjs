/**
 * Cat 1 measurement — counts type-safety violations across api/src/
 * production code (excluding test files and __tests__/ directories).
 *
 * Matches the audit's measurement method:
 *   any:                /\bany\b/  in type positions
 *   as:                 / as /
 *   non-null assertion: /\w!\./, /\w!\)/, /\w!,/, /\w!;/, /\w!$/, /\w!\s/
 *   @ts-ignore:         /@ts-ignore/
 *   @ts-expect-error:   /@ts-expect-error/
 *
 * Usage:
 *   node tools/cat1-count.mjs            # totals + per-file rankings
 *   node tools/cat1-count.mjs --file <p> # just one file
 */
import { readFileSync } from 'fs';
import { dirname, join, relative } from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..');
const ROOT = join(REPO, 'api/src');

function listProductionFiles() {
  const out = execSync('git ls-files "api/src/**/*.ts"', { cwd: REPO, encoding: 'utf-8' });
  return out
    .split(/\r?\n/)
    .filter(Boolean)
    .filter(p => !p.includes('/__tests__/'))
    .filter(p => !p.endsWith('.test.ts'))
    .filter(p => !p.endsWith('.d.ts'));
}

// Strip line/block comments and string-literal content (single, double, and
// multi-line template) so violations inside them don't count. The previous
// regex-only approach failed on multi-line backtick SQL strings; using a
// character-by-character state machine handles those correctly.
function stripComments(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const c2 = src[i + 1];
    // Block comment
    if (c === '/' && c2 === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      out += '  ';
      continue;
    }
    // Line comment
    if (c === '/' && c2 === '/') {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    // Single-quoted string
    if (c === "'") {
      out += "'";
      i++;
      while (i < n && src[i] !== "'") {
        if (src[i] === '\\') i += 2; else i++;
      }
      out += "'";
      i++;
      continue;
    }
    // Double-quoted string
    if (c === '"') {
      out += '"';
      i++;
      while (i < n && src[i] !== '"') {
        if (src[i] === '\\') i += 2; else i++;
      }
      out += '"';
      i++;
      continue;
    }
    // Template literal — handle ${...} expressions by keeping them in source
    if (c === '`') {
      out += '`';
      i++;
      while (i < n && src[i] !== '`') {
        // Enter expression: copy the ${...} contents back to output so any
        // `as` casts inside interpolations are still counted
        if (src[i] === '$' && src[i + 1] === '{') {
          out += '${';
          i += 2;
          let depth = 1;
          while (i < n && depth > 0) {
            if (src[i] === '{') depth++;
            else if (src[i] === '}') depth--;
            if (depth === 0) break;
            out += src[i];
            i++;
          }
          out += '}';
          i++;
        } else if (src[i] === '\\') {
          i += 2;
        } else {
          i++;
        }
      }
      out += '`';
      i++;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

function countViolations(src) {
  const code = stripComments(src);

  // any: word-boundary "any" used as a type, not as part of a longer identifier
  // Match :any  any[]  any>  any,  any) Promise<any> etc., but NOT "many", "anywhere"
  const anyMatches = code.match(/(?<![A-Za-z0-9_$])any(?![A-Za-z0-9_$])/g) || [];

  // as: " as " for type assertions; avoid "as default" "as const" doesn't matter for measure
  const asMatches = code.match(/ as [A-Za-z_$<{(\[]/g) || [];

  // non-null assertion: identifier or ) followed by ! followed by . , ; ) [ space EOL
  // Excludes !=, !==, ! at sentence start (logical NOT)
  const bangMatches = code.match(/[A-Za-z0-9_$\])]\![\.,;)\]\s]/g) || [];
  // Filter out !=, !== false matches (e.g., "x!==y" would have "x!=")
  const nonNullCount = bangMatches.filter(m => !m.endsWith('=')).length;

  const tsIgnore = (code.match(/@ts-ignore/g) || []).length;
  const tsExpectError = (code.match(/@ts-expect-error/g) || []).length;

  return {
    any: anyMatches.length,
    as: asMatches.length,
    nonNull: nonNullCount,
    tsIgnore,
    tsExpectError,
    total: anyMatches.length + asMatches.length + nonNullCount + tsIgnore + tsExpectError,
  };
}

function main() {
  const single = process.argv.indexOf('--file');
  if (single !== -1) {
    const f = process.argv[single + 1];
    const src = readFileSync(join(REPO, f), 'utf-8');
    const c = countViolations(src);
    console.log(`${f}: any=${c.any} as=${c.as} non-null=${c.nonNull} ts-ignore=${c.tsIgnore} ts-expect=${c.tsExpectError} TOTAL=${c.total}`);
    return;
  }

  const files = listProductionFiles();
  const perFile = files.map(f => {
    const src = readFileSync(join(REPO, f), 'utf-8');
    return { file: f, ...countViolations(src) };
  });

  const totals = perFile.reduce((acc, r) => ({
    any: acc.any + r.any,
    as: acc.as + r.as,
    nonNull: acc.nonNull + r.nonNull,
    tsIgnore: acc.tsIgnore + r.tsIgnore,
    tsExpectError: acc.tsExpectError + r.tsExpectError,
    total: acc.total + r.total,
  }), { any: 0, as: 0, nonNull: 0, tsIgnore: 0, tsExpectError: 0, total: 0 });

  console.log('=== Cat 1 — api/src/ production code only (excludes __tests__/ and *.test.ts) ===');
  console.log(`Files scanned: ${files.length}`);
  console.log(`Totals: any=${totals.any}  as=${totals.as}  non-null=${totals.nonNull}  ts-ignore=${totals.tsIgnore}  ts-expect-error=${totals.tsExpectError}`);
  console.log(`GRAND TOTAL: ${totals.total}`);
  console.log();

  console.log('=== Top 20 files by total violations ===');
  perFile.sort((a, b) => b.total - a.total).slice(0, 20).forEach(r => {
    console.log(`  ${r.total.toString().padStart(4)}  any=${r.any.toString().padStart(3)}  as=${r.as.toString().padStart(3)}  !=${r.nonNull.toString().padStart(3)}  ${r.file}`);
  });
}

main();
