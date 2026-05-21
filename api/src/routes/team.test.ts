/**
 * Critical-path coverage for the team route handlers.
 *
 * Cat 5 deliverable: the third "previously untested critical path" lives
 * here. team.ts had 8.70% statement coverage before this test, and
 * /api/team/grid is the route that received the Cat 4 JSONB functional
 * indexes — `idx_documents_weekly_week_number` and
 * `idx_documents_weekly_person_id`. Without this test, an index-induced
 * query-plan change could silently alter the grid's shape.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import crypto from 'crypto';
import { createApp } from '../app.js';
import { pool } from '../db/client.js';

describe('Team API — critical paths', () => {
  const app = createApp();
  const testRunId = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const testEmail = `team-test-${testRunId}@ship.local`;
  const testWorkspaceName = `Team Test ${testRunId}`;

  let sessionCookie: string;
  let testWorkspaceId: string;
  let testUserId: string;
  let testPersonId: string;

  beforeAll(async () => {
    const workspaceResult = await pool.query(
      `INSERT INTO workspaces (name, sprint_start_date)
       VALUES ($1, CURRENT_DATE - INTERVAL '14 days')
       RETURNING id`,
      [testWorkspaceName]
    );
    testWorkspaceId = workspaceResult.rows[0].id;

    const userResult = await pool.query(
      `INSERT INTO users (email, password_hash, name)
       VALUES ($1, 'test-hash', 'Team Test User')
       RETURNING id`,
      [testEmail]
    );
    testUserId = userResult.rows[0].id;

    await pool.query(
      `INSERT INTO workspace_memberships (workspace_id, user_id, role)
       VALUES ($1, $2, 'member')`,
      [testWorkspaceId, testUserId]
    );

    const sessionId = crypto.randomBytes(32).toString('hex');
    await pool.query(
      `INSERT INTO sessions (id, user_id, workspace_id, expires_at)
       VALUES ($1, $2, $3, now() + interval '1 hour')`,
      [sessionId, testUserId, testWorkspaceId]
    );
    sessionCookie = `session_id=${sessionId}`;

    // Person document linked to this user — the grid iterates over person docs.
    const personResult = await pool.query(
      `INSERT INTO documents (workspace_id, document_type, title, visibility, created_by, properties)
       VALUES ($1, 'person', 'Team Test Person', 'workspace', $2, $3)
       RETURNING id`,
      [testWorkspaceId, testUserId, JSON.stringify({ user_id: testUserId, email: testEmail })]
    );
    testPersonId = personResult.rows[0].id;
  });

  afterAll(async () => {
    await pool.query(
      'DELETE FROM document_associations WHERE document_id IN (SELECT id FROM documents WHERE workspace_id = $1)',
      [testWorkspaceId]
    );
    await pool.query('DELETE FROM sessions WHERE user_id = $1', [testUserId]);
    await pool.query('DELETE FROM documents WHERE workspace_id = $1', [testWorkspaceId]);
    await pool.query('DELETE FROM workspace_memberships WHERE user_id = $1', [testUserId]);
    await pool.query('DELETE FROM users WHERE id = $1', [testUserId]);
    await pool.query('DELETE FROM workspaces WHERE id = $1', [testWorkspaceId]);
  });

  /**
   * Critical path 3: GET /api/team/grid — authenticated response shape.
   *
   * Regression prevented: the grid silently dropping the `users`, `weeks`,
   * or `associations` top-level keys, or the person-document query no longer
   * surfacing the requesting user's own person. This is the route whose
   * heaviest single query was reduced from 3.35 ms to 2.47 ms by Cat 4's
   * functional indexes — a query-plan regression could silently change what
   * rows come back.
   */
  describe('GET /api/team/grid', () => {
    it('returns users, weeks, and associations with the test person included', async () => {
      const res = await request(app)
        .get('/api/team/grid?sprint_count=8')
        .set('Cookie', sessionCookie);

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('users');
      expect(res.body).toHaveProperty('weeks');
      expect(res.body).toHaveProperty('associations');
      expect(Array.isArray(res.body.users)).toBe(true);
      expect(Array.isArray(res.body.weeks)).toBe(true);

      const users: Array<{ personId: string; name: string }> = res.body.users;
      const testPerson = users.find(u => u.personId === testPersonId);
      expect(testPerson).toBeDefined();
      expect(testPerson!.name).toBe('Team Test Person');
    });
  });
});
