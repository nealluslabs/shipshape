/**
 * Cat 4 re-measurement — runs EXPLAIN ANALYZE on a representative "slowest"
 * query for each of the 5 audited flows, at the current seeded data volume
 * (688 documents, 104 issues, 35 sprints, 20 users).
 *
 * Outputs: a JSON-able summary plus the planner output for each query.
 *
 * Usage: node tools/cat4-explain.mjs
 */
import pg from 'pg';
import { config } from 'dotenv';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: join(__dirname, '../../../.env.local') });
config({ path: join(__dirname, '../../../.env') });

const { Pool } = pg;
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function setupParams() {
  const ws = await pool.query('SELECT id FROM workspaces LIMIT 1');
  const workspaceId = ws.rows[0].id;
  const alice = await pool.query(
    `SELECT id FROM users WHERE LOWER(email)=LOWER($1) LIMIT 1`,
    ['alice.chen@ship.local']
  );
  const userId = alice.rows[0].id;
  // Pick any wiki doc for the "view document" flow
  const wiki = await pool.query(
    `SELECT id FROM documents WHERE workspace_id=$1 AND document_type='wiki' LIMIT 1`,
    [workspaceId]
  );
  const docId = wiki.rows[0]?.id;
  return { workspaceId, userId, docId };
}

// Repeats EXPLAIN ANALYZE n times and returns min/median/max execution-time ms.
async function timeQuery(label, sql, params, n = 5) {
  const samples = [];
  let lastPlan = '';
  for (let i = 0; i < n; i++) {
    const result = await pool.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT) ${sql}`, params);
    const plan = result.rows.map(r => r['QUERY PLAN']).join('\n');
    lastPlan = plan;
    const m = plan.match(/Execution Time:\s+([\d.]+)\s+ms/);
    if (m) samples.push(parseFloat(m[1]));
  }
  samples.sort((a, b) => a - b);
  const median = samples[Math.floor(samples.length / 2)];
  return {
    label,
    runs: samples.length,
    min: samples[0],
    median,
    max: samples[samples.length - 1],
    samples,
    plan: lastPlan,
  };
}

async function main() {
  const { workspaceId, userId, docId } = await setupParams();
  console.log(`workspace=${workspaceId}\nuserId=${userId}\nsampleDocId=${docId}\n`);

  const results = [];

  // Flow 1 — Load main page (my-week): heaviest is the join-heavy "assigned issues" query
  results.push(await timeQuery(
    'my-week: assigned issues with sprint+program joins',
    `SELECT d.id, d.title, d.properties, d.ticket_number,
            sprint_assoc.related_id as sprint_id,
            sprint.title as sprint_name,
            (sprint.properties->>'sprint_number')::int as sprint_number,
            p.title as program_name
     FROM documents d
     LEFT JOIN document_associations sprint_assoc ON sprint_assoc.document_id = d.id AND sprint_assoc.relationship_type = 'sprint'
     LEFT JOIN documents sprint ON sprint.id = sprint_assoc.related_id AND sprint.document_type = 'sprint'
     LEFT JOIN document_associations prog_da ON d.id = prog_da.document_id AND prog_da.relationship_type = 'program'
     LEFT JOIN documents p ON prog_da.related_id = p.id AND p.document_type = 'program'
     WHERE d.workspace_id = $1
       AND d.document_type = 'issue'
       AND (d.properties->>'assignee_id')::uuid = $2
       AND d.properties->>'state' NOT IN ('done', 'cancelled')`,
    [workspaceId, userId]
  ));

  // Flow 2 — View a document: SELECT FROM documents WHERE id (the dominant query in this flow)
  results.push(await timeQuery(
    'view document: SELECT by id',
    `SELECT d.*, u.name as created_by_name
     FROM documents d
     LEFT JOIN users u ON d.created_by = u.id
     WHERE d.id = $1`,
    [docId]
  ));

  // Flow 3 — List issues: documents filtered by issue + workspace, with associations
  results.push(await timeQuery(
    'list issues: documents type=issue with joins',
    `SELECT d.id, d.title, d.properties, d.ticket_number, d.updated_at,
            sprint_assoc.related_id as sprint_id,
            sprint.title as sprint_name,
            prog_da.related_id as program_id,
            p.title as program_name
     FROM documents d
     LEFT JOIN document_associations sprint_assoc ON sprint_assoc.document_id = d.id AND sprint_assoc.relationship_type = 'sprint'
     LEFT JOIN documents sprint ON sprint.id = sprint_assoc.related_id
     LEFT JOIN document_associations prog_da ON prog_da.document_id = d.id AND prog_da.relationship_type = 'program'
     LEFT JOIN documents p ON prog_da.related_id = p.id
     WHERE d.workspace_id = $1
       AND d.document_type = 'issue'
       AND d.archived_at IS NULL
       AND d.deleted_at IS NULL
     ORDER BY d.updated_at DESC
     LIMIT 100`,
    [workspaceId]
  ));

  // Flow 4 — Load sprint board (team/grid): heaviest is the cross-sprint plans/retros gather
  results.push(await timeQuery(
    'team grid: weekly plans across sprints with person joins',
    `SELECT d.id, d.title, d.properties, d.content,
            person.id as person_doc_id,
            person.title as person_name,
            (person.properties->>'user_id') as person_user_id
     FROM documents d
     JOIN documents person ON person.id = (d.properties->>'person_id')::uuid AND person.document_type = 'person'
     WHERE d.workspace_id = $1
       AND d.document_type IN ('weekly_plan', 'weekly_retro')
       AND (d.properties->>'week_number')::int BETWEEN 10 AND 17
     ORDER BY (d.properties->>'week_number')::int DESC, person.title`,
    [workspaceId]
  ));

  // Flow 5 — Search content (mentions): ILIKE prefix search across documents
  results.push(await timeQuery(
    'search mentions: documents ILIKE title prefix',
    `SELECT id, title, document_type
     FROM documents
     WHERE workspace_id = $1
       AND archived_at IS NULL
       AND deleted_at IS NULL
       AND title ILIKE $2
     ORDER BY title
     LIMIT 20`,
    [workspaceId, 'pro%']
  ));

  console.log('=== Cat 4 EXPLAIN ANALYZE — re-measured at current data volume ===\n');
  for (const r of results) {
    console.log(`Flow: ${r.label}`);
    console.log(`  Execution time (ms): min=${r.min.toFixed(2)}  median=${r.median.toFixed(2)}  max=${r.max.toFixed(2)}  (n=${r.runs})`);
    console.log(`  Samples: [${r.samples.map(s => s.toFixed(2)).join(', ')}]`);
    console.log();
  }

  console.log('\n=== Sample plans (last run of each) ===\n');
  for (const r of results) {
    console.log(`--- ${r.label} ---`);
    console.log(r.plan.split('\n').slice(0, 12).join('\n'));
    console.log('...\n');
  }

  await pool.end();
}

main().catch(err => { console.error(err); process.exit(1); });
