/**
 * Critical-path coverage for the dashboard route handlers.
 *
 * Cat 5 deliverable: two of the three "previously untested critical paths"
 * required by the audit live here. The third lives in team.test.ts. These
 * routes were called out by the Cat 3 audit as the worst-performing endpoints
 * but had only 1.98% statement coverage — meaning every Cat 3 / Cat 4
 * optimization landed on code with no behavioural net underneath it.
 *
 * Each test exercises the route over HTTP via supertest against a real DB,
 * so behavioural regressions (response shape, grouping logic, person lookup)
 * are caught even when the underlying SQL changes.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import crypto from 'crypto';
import { createApp } from '../app.js';
import { pool } from '../db/client.js';

describe('Dashboard API — critical paths', () => {
  const app = createApp();
  const testRunId = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const testEmail = `dashboard-test-${testRunId}@ship.local`;
  const testWorkspaceName = `Dashboard Test ${testRunId}`;

  let sessionCookie: string;
  let testWorkspaceId: string;
  let testUserId: string;
  let testPersonId: string;
  let testProgramId: string;
  let testProjectId: string;

  beforeAll(async () => {
    // Workspace with an explicit sprint_start_date so my-week / my-work can
    // compute a deterministic current week / sprint number.
    const workspaceResult = await pool.query(
      `INSERT INTO workspaces (name, sprint_start_date)
       VALUES ($1, CURRENT_DATE - INTERVAL '14 days')
       RETURNING id`,
      [testWorkspaceName]
    );
    testWorkspaceId = workspaceResult.rows[0].id;

    const userResult = await pool.query(
      `INSERT INTO users (email, password_hash, name)
       VALUES ($1, 'test-hash', 'Dashboard Test User')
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

    // Person document for this user — required by GET /my-week.
    const personResult = await pool.query(
      `INSERT INTO documents (workspace_id, document_type, title, visibility, created_by, properties)
       VALUES ($1, 'person', 'Dashboard Test Person', 'workspace', $2, $3)
       RETURNING id`,
      [testWorkspaceId, testUserId, JSON.stringify({ user_id: testUserId, email: testEmail })]
    );
    testPersonId = personResult.rows[0].id;

    // Program + project so my-work has a complete dependency chain to walk.
    const programResult = await pool.query(
      `INSERT INTO documents (workspace_id, document_type, title, visibility, created_by)
       VALUES ($1, 'program', 'Dashboard Test Program', 'workspace', $2)
       RETURNING id`,
      [testWorkspaceId, testUserId]
    );
    testProgramId = programResult.rows[0].id;

    const projectResult = await pool.query(
      `INSERT INTO documents (workspace_id, document_type, title, visibility, created_by)
       VALUES ($1, 'project', 'Dashboard Test Project', 'workspace', $2)
       RETURNING id`,
      [testWorkspaceId, testUserId]
    );
    testProjectId = projectResult.rows[0].id;

    await pool.query(
      `INSERT INTO document_associations (document_id, related_id, relationship_type)
       VALUES ($1, $2, 'program')`,
      [testProjectId, testProgramId]
    );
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
   * Critical path 1: GET /api/dashboard/my-week — happy path / response shape.
   *
   * Regression prevented: my-week silently breaking if the person-document
   * lookup query changes, the sprint-start-date computation changes, or any
   * of the seven sequential queries removes a top-level field. The MyWeek UI
   * relies on every key in this response being present.
   */
  describe('GET /api/dashboard/my-week', () => {
    it('returns the user\'s week with the documented response shape', async () => {
      const res = await request(app)
        .get('/api/dashboard/my-week')
        .set('Cookie', sessionCookie);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        person_id: testPersonId,
        person_name: 'Dashboard Test Person',
      });
      expect(res.body.week).toBeDefined();
      expect(typeof res.body.week.week_number).toBe('number');
      expect(typeof res.body.week.current_week_number).toBe('number');
      expect(res.body.week.current_week_number).toBeGreaterThanOrEqual(1);
      expect(typeof res.body.week.start_date).toBe('string');
      expect(typeof res.body.week.end_date).toBe('string');
      expect(typeof res.body.week.is_current).toBe('boolean');
      // The other top-level keys the MyWeek UI depends on:
      expect(res.body).toHaveProperty('plan');
      expect(res.body).toHaveProperty('retro');
      expect(Array.isArray(res.body.standups)).toBe(true);
      expect(Array.isArray(res.body.projects)).toBe(true);
    });
  });

  /**
   * Critical path 2: GET /api/dashboard/my-work — assigned-work grouping.
   *
   * Regression prevented: the assignee filter or the urgency-grouping logic
   * silently dropping assigned issues from the response. This is the same
   * query path that received the Cat 4 cached-isAdmin and the JSONB
   * functional-index optimizations — without this test those optimizations
   * could quietly change behaviour.
   */
  describe('GET /api/dashboard/my-work', () => {
    let testIssueId: string;

    beforeAll(async () => {
      const issueResult = await pool.query(
        `INSERT INTO documents (workspace_id, document_type, title, visibility, created_by, properties)
         VALUES ($1, 'issue', 'Dashboard Test Assigned Issue', 'workspace', $2, $3)
         RETURNING id`,
        [
          testWorkspaceId,
          testUserId,
          JSON.stringify({
            assignee_id: testUserId,
            state: 'in_progress',
            priority: 'high',
          }),
        ]
      );
      testIssueId = issueResult.rows[0].id;

      await pool.query(
        `INSERT INTO document_associations (document_id, related_id, relationship_type)
         VALUES ($1, $2, 'project')`,
        [testIssueId, testProjectId]
      );
    });

    it('returns assigned issues in items and grouped by urgency', async () => {
      const res = await request(app)
        .get('/api/dashboard/my-work')
        .set('Cookie', sessionCookie);

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('items');
      expect(res.body).toHaveProperty('grouped');
      expect(typeof res.body.current_sprint_number).toBe('number');

      const items: Array<{ id: string; type: string; urgency: string }> = res.body.items;
      const assignedIssue = items.find(i => i.id === testIssueId);
      expect(assignedIssue).toBeDefined();
      expect(assignedIssue!.type).toBe('issue');
      expect(['overdue', 'this_sprint', 'later']).toContain(assignedIssue!.urgency);

      const grouped = res.body.grouped as {
        overdue: Array<{ id: string }>;
        this_sprint: Array<{ id: string }>;
        later: Array<{ id: string }>;
      };
      expect(grouped).toHaveProperty('overdue');
      expect(grouped).toHaveProperty('this_sprint');
      expect(grouped).toHaveProperty('later');
      const allGroupedIds = [
        ...grouped.overdue,
        ...grouped.this_sprint,
        ...grouped.later,
      ].map(i => i.id);
      expect(allGroupedIds).toContain(testIssueId);
    });
  });
});
