/**
 * Bulk seed — brings DB up to benchmark data volume targets:
 *   20+ users, 500+ documents, 100+ issues, 10+ sprints
 *
 * Idempotent: safe to run multiple times.
 * Run with: pnpm --filter api db:seed-bulk
 */
import pg from 'pg';
import bcrypt from 'bcryptjs';
import { config } from 'dotenv';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
config({ path: join(__dirname, '../../.env.local') });
config({ path: join(__dirname, '../../.env') });

const { Pool } = pg;

const EXTRA_USERS = [
  { email: 'karen.young@ship.local',   name: 'Karen Young'    },
  { email: 'liam.davis@ship.local',    name: 'Liam Davis'     },
  { email: 'maria.santos@ship.local',  name: 'Maria Santos'   },
  { email: 'nathan.lee@ship.local',    name: 'Nathan Lee'     },
  { email: 'olivia.park@ship.local',   name: 'Olivia Park'    },
  { email: 'peter.zhang@ship.local',   name: 'Peter Zhang'    },
  { email: 'quinn.adams@ship.local',   name: 'Quinn Adams'    },
  { email: 'rachel.turner@ship.local', name: 'Rachel Turner'  },
  { email: 'sam.wilson@ship.local',    name: 'Sam Wilson'     },
];

const PLAN_ITEMS = [
  ['Implement feature flag system', 'Write unit tests for auth flow', 'Review open PRs from team', 'Update API documentation'],
  ['Refactor database queries', 'Set up integration test suite', 'Fix bug in pagination logic', 'Pair with team on architecture'],
  ['Build notification service', 'Optimise slow dashboard queries', 'Conduct accessibility audit', 'Update dependency versions'],
  ['Design data export pipeline', 'Implement rate-limiting headers', 'Fix memory leak in job runner', 'Document new API endpoints'],
  ['Create admin settings UI', 'Add retry logic to API client', 'Profile and fix N+1 queries', 'Set up staging smoke tests'],
  ['Implement webhook delivery', 'Add structured logging', 'Review security configuration', 'Write runbook for on-call'],
  ['Build CSV import feature', 'Improve error messages', 'Upgrade PostgreSQL client', 'Run load tests on staging'],
  ['Implement SSO integration', 'Add dark mode support', 'Reduce bundle size by 20%', 'Fix flaky end-to-end tests'],
  ['Create data migration script', 'Implement soft-delete pattern', 'Add response caching layer', 'Update onboarding flow'],
];

const RETRO_ITEMS = [
  ['Feature flags shipped and verified in staging', 'Unit test coverage at 88%', 'Merged 5 PRs including critical security fix', 'API docs fully up to date'],
  ['DB queries refactored to prepared statements', 'Integration tests covering 3 new flows', 'Pagination fixed across all list views', 'Architecture proposal shared with team'],
  ['Notification service live with email + in-app', 'Dashboard P95 latency down 40%', 'Fixed 7 accessibility violations', 'All deps updated, no breaking changes'],
  ['Export pipeline shipping CSV and JSON', 'Rate-limit headers on all public routes', 'Memory leak patched and monitored', 'Endpoint docs reviewed by consumers'],
  ['Settings UI shipped and QA approved', 'Retry logic with exponential backoff live', 'Eliminated 12 N+1 queries', 'Staging smoke tests green'],
  ['Webhook delivery with retry queue live', 'Structured logs in Datadog with full trace', 'Security config reviewed by infosec', 'Runbook merged and shared'],
  ['CSV import handling 50k rows in under 2s', 'Error messages user-tested and improved', 'pg driver upgraded to v8.x', 'Load test baseline established'],
  ['SSO integration live for all users', 'Dark mode preference persisted', 'Bundle reduced 22% via code splitting', 'All flaky tests stabilised'],
  ['Migration script run on staging successfully', 'Soft-delete on 4 resource types', 'Cache hit rate 71% in staging', 'Onboarding conversion up 8%'],
];

function makePlan(items: string[]) {
  return {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'What I plan to accomplish this week' }] },
      { type: 'bulletList', content: items.map(t => ({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] })) },
    ],
  };
}

function makeRetro(items: string[]) {
  return {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'What I delivered this week' }] },
      { type: 'bulletList', content: items.map(t => ({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] })) },
    ],
  };
}

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });

  // Resolve workspace id dynamically
  const wsRow = await pool.query('SELECT id FROM workspaces LIMIT 1');
  const workspaceId: string = wsRow.rows[0].id;

  console.log('🌱 Bulk seed starting...');
  console.log(`   Workspace: ${workspaceId}`);

  const passwordHash = await bcrypt.hash('admin123', 10);

  // ── 1. Extra users ──────────────────────────────────────────────────────────
  let usersAdded = 0;
  for (const u of EXTRA_USERS) {
    const ex = await pool.query('SELECT id FROM users WHERE LOWER(email)=LOWER($1)', [u.email]);
    if (!ex.rows[0]) {
      await pool.query(
        'INSERT INTO users (email, password_hash, name, last_workspace_id) VALUES ($1,$2,$3,$4)',
        [u.email, passwordHash, u.name, workspaceId],
      );
      usersAdded++;
    }
  }
  console.log(`✅ Users: ${usersAdded} added (${EXTRA_USERS.length - usersAdded} already existed)`);

  // ── 2. Memberships + person docs for ALL users in workspace ─────────────────
  const allUsersResult = await pool.query('SELECT id, name, email FROM users');
  const allUsers = allUsersResult.rows as Array<{ id: string; name: string; email: string }>;

  let membershipsAdded = 0;
  let personDocsAdded = 0;
  const personDocId: Record<string, string> = {};

  for (const u of allUsers) {
    // Membership
    const memEx = await pool.query(
      'SELECT id FROM workspace_memberships WHERE workspace_id=$1 AND user_id=$2',
      [workspaceId, u.id],
    );
    if (!memEx.rows[0]) {
      await pool.query(
        'INSERT INTO workspace_memberships (workspace_id, user_id, role) VALUES ($1,$2,$3)',
        [workspaceId, u.id, 'member'],
      );
      membershipsAdded++;
    }

    // Person doc
    const pdEx = await pool.query(
      `SELECT id FROM documents WHERE workspace_id=$1 AND document_type='person' AND properties->>'user_id'=$2`,
      [workspaceId, u.id],
    );
    if (pdEx.rows[0]) {
      personDocId[u.id] = pdEx.rows[0].id;
    } else {
      const r = await pool.query(
        `INSERT INTO documents (workspace_id, document_type, title, properties, created_by)
         VALUES ($1,'person',$2,$3,$4) RETURNING id`,
        [workspaceId, u.name, JSON.stringify({ user_id: u.id, email: u.email }), u.id],
      );
      personDocId[u.id] = r.rows[0].id;
      personDocsAdded++;
    }
  }
  console.log(`✅ Memberships: ${membershipsAdded} added | Person docs: ${personDocsAdded} added`);

  // ── 3. Gather projects and week numbers ─────────────────────────────────────
  const projectsResult = await pool.query(
    `SELECT id FROM documents WHERE workspace_id=$1 AND document_type='project'`,
    [workspaceId],
  );
  const projectIds = projectsResult.rows.map((r: { id: string }) => r.id);

  const weekNumsResult = await pool.query(
    `SELECT DISTINCT (properties->>'sprint_number')::int AS wn
     FROM documents WHERE workspace_id=$1 AND document_type::text LIKE '%sprint%'
     ORDER BY wn`,
    [workspaceId],
  );
  const weekNumbers: number[] = weekNumsResult.rows.map((r: { wn: number }) => r.wn);

  const wsSprintRow = await pool.query('SELECT sprint_start_date FROM workspaces WHERE id=$1', [workspaceId]);
  const sprintStart = new Date(wsSprintRow.rows[0].sprint_start_date);
  const daysSince = Math.floor((Date.now() - sprintStart.getTime()) / 86400000);
  const currentWeek = Math.max(1, Math.floor(daysSince / 7) + 1);

  console.log(`   ${weekNumbers.length} week numbers (${weekNumbers[0]}–${weekNumbers[weekNumbers.length - 1]}), current week ${currentWeek}`);
  console.log(`   ${allUsers.length} users, ${projectIds.length} projects`);

  // ── 4. Weekly plans + retros for every person × every week ──────────────────
  let plansAdded = 0;
  let retrosAdded = 0;

  for (let pi = 0; pi < allUsers.length; pi++) {
    const user = allUsers[pi]!;
    const pdId = personDocId[user.id];
    if (!pdId) continue;

    const contentIdx = pi % PLAN_ITEMS.length;

    for (let wi = 0; wi < weekNumbers.length; wi++) {
      const wn = weekNumbers[wi]!;
      const projectId = projectIds[(pi + wi) % projectIds.length]!;
      const isPast    = wn < currentWeek;
      const isCurrent = wn === currentWeek;

      if (isPast) {
        const skipPlan  = (pi + wi) % 9 === 4;
        const skipRetro = (pi + wi) % 8 === 3;

        if (!skipPlan) {
          const ex = await pool.query(
            `SELECT id FROM documents WHERE workspace_id=$1 AND document_type='weekly_plan'
             AND properties->>'person_id'=$2 AND (properties->>'week_number')::int=$3`,
            [workspaceId, pdId, wn],
          );
          if (!ex.rows[0]) {
            await pool.query(
              `INSERT INTO documents (workspace_id, document_type, title, content, properties, visibility, created_by)
               VALUES ($1,'weekly_plan',$2,$3,$4,'workspace',$5)`,
              [workspaceId, `Week ${wn} Plan`,
                JSON.stringify(makePlan(PLAN_ITEMS[contentIdx]!)),
                JSON.stringify({ person_id: pdId, project_id: projectId, week_number: wn, submitted_at: new Date().toISOString() }),
                user.id],
            );
            plansAdded++;
          }
        }

        if (!skipRetro) {
          const ex = await pool.query(
            `SELECT id FROM documents WHERE workspace_id=$1 AND document_type='weekly_retro'
             AND properties->>'person_id'=$2 AND (properties->>'week_number')::int=$3`,
            [workspaceId, pdId, wn],
          );
          if (!ex.rows[0]) {
            await pool.query(
              `INSERT INTO documents (workspace_id, document_type, title, content, properties, visibility, created_by)
               VALUES ($1,'weekly_retro',$2,$3,$4,'workspace',$5)`,
              [workspaceId, `Week ${wn} Retro`,
                JSON.stringify(makeRetro(RETRO_ITEMS[contentIdx]!)),
                JSON.stringify({ person_id: pdId, project_id: projectId, week_number: wn, submitted_at: new Date().toISOString() }),
                user.id],
            );
            retrosAdded++;
          }
        }
      }

      if (isCurrent && (pi + wi) % 5 !== 0) {
        const ex = await pool.query(
          `SELECT id FROM documents WHERE workspace_id=$1 AND document_type='weekly_plan'
           AND properties->>'person_id'=$2 AND (properties->>'week_number')::int=$3`,
          [workspaceId, pdId, wn],
        );
        if (!ex.rows[0]) {
          await pool.query(
            `INSERT INTO documents (workspace_id, document_type, title, content, properties, visibility, created_by)
             VALUES ($1,'weekly_plan',$2,$3,$4,'workspace',$5)`,
            [workspaceId, `Week ${wn} Plan`,
              JSON.stringify(makePlan(PLAN_ITEMS[contentIdx]!)),
              JSON.stringify({ person_id: pdId, project_id: projectId, week_number: wn, submitted_at: new Date().toISOString() }),
              user.id],
          );
          plansAdded++;
        }
      }
    }
  }

  console.log(`✅ Weekly plans added:  ${plansAdded}`);
  console.log(`✅ Weekly retros added: ${retrosAdded}`);

  // ── 5. Historical plans + retros for weeks 1 → (first sprint week - 1) ──────
  // These are fully-past weeks with no sprint doc — just plan/retro records.
  const firstSprintWeek = weekNumbers[0] ?? currentWeek;
  let histPlans = 0;
  let histRetros = 0;

  for (let wn = 1; wn < firstSprintWeek; wn++) {
    for (let pi = 0; pi < allUsers.length; pi++) {
      const user = allUsers[pi]!;
      const pdId = personDocId[user.id];
      if (!pdId) continue;

      const contentIdx = (pi + wn) % PLAN_ITEMS.length;
      const projectId  = projectIds[(pi + wn) % projectIds.length]!;
      const skipPlan   = (pi + wn) % 9 === 4;
      const skipRetro  = (pi + wn) % 8 === 3;

      if (!skipPlan) {
        const ex = await pool.query(
          `SELECT id FROM documents WHERE workspace_id=$1 AND document_type='weekly_plan'
           AND properties->>'person_id'=$2 AND (properties->>'week_number')::int=$3`,
          [workspaceId, pdId, wn],
        );
        if (!ex.rows[0]) {
          await pool.query(
            `INSERT INTO documents (workspace_id, document_type, title, content, properties, visibility, created_by)
             VALUES ($1,'weekly_plan',$2,$3,$4,'workspace',$5)`,
            [workspaceId, `Week ${wn} Plan`,
              JSON.stringify(makePlan(PLAN_ITEMS[contentIdx]!)),
              JSON.stringify({ person_id: pdId, project_id: projectId, week_number: wn, submitted_at: new Date().toISOString() }),
              user.id],
          );
          histPlans++;
        }
      }

      if (!skipRetro) {
        const ex = await pool.query(
          `SELECT id FROM documents WHERE workspace_id=$1 AND document_type='weekly_retro'
           AND properties->>'person_id'=$2 AND (properties->>'week_number')::int=$3`,
          [workspaceId, pdId, wn],
        );
        if (!ex.rows[0]) {
          await pool.query(
            `INSERT INTO documents (workspace_id, document_type, title, content, properties, visibility, created_by)
             VALUES ($1,'weekly_retro',$2,$3,$4,'workspace',$5)`,
            [workspaceId, `Week ${wn} Retro`,
              JSON.stringify(makeRetro(RETRO_ITEMS[contentIdx]!)),
              JSON.stringify({ person_id: pdId, project_id: projectId, week_number: wn, submitted_at: new Date().toISOString() }),
              user.id],
          );
          histRetros++;
        }
      }
    }
  }
  console.log(`✅ Historical plans added:  ${histPlans} (weeks 1–${firstSprintWeek - 1})`);
  console.log(`✅ Historical retros added: ${histRetros} (weeks 1–${firstSprintWeek - 1})`);

  // ── 5. Final counts ──────────────────────────────────────────────────────────
  const c = (await pool.query(`
    SELECT
      (SELECT COUNT(*) FROM users)                                                        AS users,
      (SELECT COUNT(*) FROM documents WHERE workspace_id=$1)                             AS docs,
      (SELECT COUNT(*) FROM documents WHERE workspace_id=$1 AND document_type='issue')   AS issues,
      (SELECT COUNT(*) FROM documents WHERE workspace_id=$1 AND document_type::text LIKE '%sprint%') AS sprints
  `, [workspaceId])).rows[0];

  console.log('\n📊 Final data volume:');
  console.log(`   Users:   ${c.users}   (target ≥20)  ${Number(c.users)   >= 20  ? '✅' : '❌'}`);
  console.log(`   Docs:    ${c.docs}  (target ≥500) ${Number(c.docs)    >= 500 ? '✅' : '❌'}`);
  console.log(`   Issues:  ${c.issues}  (target ≥100) ${Number(c.issues)  >= 100 ? '✅' : '❌'}`);
  console.log(`   Sprints: ${c.sprints}   (target ≥10)  ${Number(c.sprints) >= 10  ? '✅' : '❌'}`);

  await pool.end();
  console.log('\n✅ Bulk seed complete.');
}

main().catch(err => { console.error('Bulk seed failed:', err); process.exit(1); });
