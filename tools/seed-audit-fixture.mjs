#!/usr/bin/env node
/**
 * Audit-report dataset alignment fixture.
 *
 * `docs/audit_report.md` (the cross-category report top-of-file) claims this
 * dataset:
 *   Users: 20, Documents: 688, Issues: 104, Projects: 15, Programs: 5,
 *   Sprints: 35, People: 20
 *
 * The current `api/src/db/seed.ts` produces:
 *   Users: 11 (dev + 10 team members), Persons: 13, Documents: 259,
 *   Issues: 104, Projects: 15, Programs: 5, Sprints: 35
 *
 * Issues/Projects/Programs/Sprints already match. Users, People, and total
 * Documents are short. This script tops the dataset up to the audit_report
 * targets so security probe runs are evaluated against the same dataset every
 * other audit category was evaluated against.
 *
 * It is idempotent: re-running it does NOT keep adding rows. It only adds rows
 * if the table is below target. Every row it adds is title-prefixed with
 * "[audit-fixture]" so it can be identified and removed later if needed.
 *
 * Usage:
 *   pnpm db:seed                    # base seed first
 *   node tools/seed-audit-fixture.mjs   # then top up
 */
import { createRequire } from 'module';
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Load DATABASE_URL from api/.env.local (don't depend on shell env).
const envPath = join(__dirname, '../api/.env.local');
const env = Object.fromEntries(
  readFileSync(envPath, 'utf-8').split('\n')
    .filter(l => l && !l.startsWith('#'))
    .map(l => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1)]; })
);

// `pg` is hoisted in this workspace's api package; `bcrypt` is not always
// reachable from the worktree root via createRequire on Windows + pnpm, so we
// avoid hashing a new password here and instead reuse dev@ship.local's existing
// password_hash for any fixture users. That hash is a valid bcrypt hash of
// "admin123" — bcrypt.compare verifies any "admin123" against it regardless of
// salt, so every fixture user accepts the same password as the seed users.
const require = createRequire(join(__dirname, '../api/package.json'));
const { Pool } = require('pg');

const TARGET_USERS    = 20;
const TARGET_PERSONS  = 20;
const TARGET_DOCUMENTS = 688;

const pool = new Pool({ connectionString: env.DATABASE_URL });

const q = async (sql, params = []) => (await pool.query(sql, params)).rows;
const count = async (sql, params = []) => parseInt((await q(sql, params))[0].c, 10);

async function main() {
  const workspaceId = (await q(`SELECT id FROM workspaces ORDER BY created_at LIMIT 1`))[0]?.id;
  if (!workspaceId) { throw new Error('No workspace found — run `pnpm db:seed` first.'); }

  const devRow = (await q(`SELECT id, password_hash FROM users WHERE email = 'dev@ship.local'`))[0];
  if (!devRow) { throw new Error('dev@ship.local user not found — run `pnpm db:seed` first.'); }
  const devUserId = devRow.id;
  const sharedPasswordHash = devRow.password_hash; // bcrypt hash of "admin123"

  // ── 1. Top up users + Person docs to TARGET_USERS / TARGET_PERSONS ────────
  const userCount    = await count(`SELECT count(*)::int c FROM users`);
  const personCount  = await count(`SELECT count(*)::int c FROM documents WHERE document_type = 'person'`);
  const userGap   = Math.max(0, TARGET_USERS - userCount);
  const personGap = Math.max(0, TARGET_PERSONS - personCount);
  const gap = Math.max(userGap, personGap);

  if (gap > 0) {
    const passwordHash = sharedPasswordHash;
    let added = 0;
    for (let i = 1; i <= gap; i++) {
      // Stable, predictable email so re-runs collide on UNIQUE(email) and skip.
      const email = `fixture-user-${String(i).padStart(2, '0')}@ship.local`;
      const name  = `Fixture User ${i}`;

      const existing = await q(`SELECT id FROM users WHERE LOWER(email) = LOWER($1)`, [email]);
      let userId;
      if (existing[0]) {
        userId = existing[0].id;
      } else {
        const ins = await q(
          `INSERT INTO users (email, password_hash, name, last_workspace_id)
           VALUES ($1, $2, $3, $4) RETURNING id`,
          [email, passwordHash, name, workspaceId]
        );
        userId = ins[0].id;
        added++;
      }

      // Membership (idempotent via UNIQUE(workspace_id, user_id))
      await q(
        `INSERT INTO workspace_memberships (workspace_id, user_id, role)
         VALUES ($1, $2, 'member')
         ON CONFLICT (workspace_id, user_id) DO NOTHING`,
        [workspaceId, userId]
      );

      // Person doc (look up by user_id in properties to be idempotent)
      const personExisting = await q(
        `SELECT id FROM documents
         WHERE workspace_id = $1 AND document_type = 'person'
           AND (properties->>'user_id') = $2`,
        [workspaceId, userId]
      );
      if (!personExisting[0]) {
        await q(
          `INSERT INTO documents (workspace_id, document_type, title, visibility, created_by, properties)
           VALUES ($1, 'person', $2, 'workspace', $3, $4::jsonb)`,
          [workspaceId, `[audit-fixture] ${name}`, devUserId, JSON.stringify({ user_id: userId, email })]
        );
      }
    }
    console.log(`✅ Users / Persons topped up (added ${added} users; rows that already existed were skipped)`);
  } else {
    console.log(`ℹ️  Users (${userCount}) and Persons (${personCount}) already at/above target`);
  }

  // ── 2. Top up documents to TARGET_DOCUMENTS with audit-fixture wikis ──────
  const docCount = await count(`SELECT count(*)::int c FROM documents`);
  const docGap = Math.max(0, TARGET_DOCUMENTS - docCount);
  if (docGap > 0) {
    // Idempotent strategy: title format `[audit-fixture] Padding wiki NNNN`.
    // We INSERT only the ones that don't already exist (by exact title match).
    let added = 0;
    for (let i = 1; i <= docGap; i++) {
      const title = `[audit-fixture] Padding wiki ${String(i).padStart(4, '0')}`;
      const existing = await q(
        `SELECT id FROM documents WHERE workspace_id = $1 AND title = $2 LIMIT 1`,
        [workspaceId, title]
      );
      if (existing[0]) continue;
      await q(
        `INSERT INTO documents (workspace_id, document_type, title, visibility, created_by)
         VALUES ($1, 'wiki', $2, 'workspace', $3)`,
        [workspaceId, title, devUserId]
      );
      added++;
    }
    console.log(`✅ Documents topped up (added ${added} wiki rows; existing rows skipped)`);
  } else {
    console.log(`ℹ️  Documents (${docCount}) already at/above target`);
  }

  // ── 3. Report final counts ────────────────────────────────────────────────
  const finalUsers   = await count(`SELECT count(*)::int c FROM users`);
  const finalPersons = await count(`SELECT count(*)::int c FROM documents WHERE document_type = 'person'`);
  const finalDocs    = await count(`SELECT count(*)::int c FROM documents`);
  const finalIssues  = await count(`SELECT count(*)::int c FROM documents WHERE document_type = 'issue'`);
  const finalProjects = await count(`SELECT count(*)::int c FROM documents WHERE document_type = 'project'`);
  const finalPrograms = await count(`SELECT count(*)::int c FROM documents WHERE document_type = 'program'`);
  const finalSprints  = await count(`SELECT count(*)::int c FROM documents WHERE document_type = 'sprint'`);

  console.log('\n📊 Final dataset (target ← actual):');
  console.log(`   Users:     20  ← ${finalUsers}    ${finalUsers   >= 20  ? '✓' : '✗'}`);
  console.log(`   Persons:   20  ← ${finalPersons}  ${finalPersons >= 20  ? '✓' : '✗'}`);
  console.log(`   Documents: 688 ← ${finalDocs}     ${finalDocs    >= 688 ? '✓' : '✗'}`);
  console.log(`   Issues:    104 ← ${finalIssues}   ${finalIssues  >= 104 ? '✓' : '✗'}`);
  console.log(`   Projects:  15  ← ${finalProjects} ${finalProjects >= 15 ? '✓' : '✗'}`);
  console.log(`   Programs:  5   ← ${finalPrograms} ${finalPrograms >= 5  ? '✓' : '✗'}`);
  console.log(`   Sprints:   35  ← ${finalSprints}  ${finalSprints >= 35  ? '✓' : '✗'}`);

  await pool.end();
}

main().catch(err => { console.error('Fixture failed:', err); process.exit(1); });
