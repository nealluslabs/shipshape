/**
 * Cat 1 helper — categorize the `as` cast patterns in a target file so we
 * can decide what fixes to apply.
 */
import { readFileSync } from 'fs';

const file = process.argv[2];
if (!file) { console.error('Usage: node tools/cat1-analyze.mjs <file>'); process.exit(1); }

// State-machine stripper that handles multi-line backtick strings + ${...}
function stripComments(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const c2 = src[i + 1];
    if (c === '/' && c2 === '*') { i += 2; while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i++; i += 2; out += '  '; continue; }
    if (c === '/' && c2 === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === "'") { out += "'"; i++; while (i < n && src[i] !== "'") { if (src[i] === '\\') i += 2; else i++; } out += "'"; i++; continue; }
    if (c === '"') { out += '"'; i++; while (i < n && src[i] !== '"') { if (src[i] === '\\') i += 2; else i++; } out += '"'; i++; continue; }
    if (c === '`') {
      out += '`'; i++;
      while (i < n && src[i] !== '`') {
        if (src[i] === '$' && src[i + 1] === '{') {
          out += '${'; i += 2;
          let depth = 1;
          while (i < n && depth > 0) {
            if (src[i] === '{') depth++;
            else if (src[i] === '}') depth--;
            if (depth === 0) break;
            out += src[i]; i++;
          }
          out += '}'; i++;
        } else if (src[i] === '\\') i += 2;
        else i++;
      }
      out += '`'; i++;
      continue;
    }
    out += c; i++;
  }
  return out;
}

const src = readFileSync(file, 'utf-8');
const s = stripComments(src);

const lines = s.split('\n');
const asMatches = [];
const bangSamples = [];
lines.forEach((l, i) => {
  const am = l.match(/ as [A-Za-z_$<{(\[]\S*/g) || [];
  am.forEach(m => asMatches.push({ line: i+1, match: m, ctx: l.trim().slice(0, 80) }));
  const bm = l.match(/[A-Za-z0-9_$\])]\![\.,;)\]\s]/g) || [];
  bm.forEach(m => { if (!m.endsWith('=')) bangSamples.push({ line: i+1, ctx: l.trim().slice(0, 80) }); });
});

console.log(`Total " as " matches: ${asMatches.length}`);
const byMatch = {};
asMatches.forEach(m => { byMatch[m.match] = (byMatch[m.match] || 0) + 1; });
console.log('Top as-cast patterns:');
Object.entries(byMatch).sort((a,b)=>b[1]-a[1]).slice(0,15).forEach(([k,v]) => console.log(`  ${v.toString().padStart(3)} ${k}`));

const anyMatches = (s.match(/(?<![A-Za-z0-9_$])any(?![A-Za-z0-9_$])/g) || []).length;
console.log(`\nany: ${anyMatches}`);
console.log(`non-null !: ${bangSamples.length}`);
console.log('\nAll non-null contexts:');
bangSamples.forEach(s => console.log(`  L${s.line}: ${s.ctx}`));
