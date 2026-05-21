import { beforeAll, afterAll } from 'vitest'
import { pool } from '../db/client.js'

// Test setup for API integration tests
// This runs before all tests in each test file

beforeAll(async () => {
  // Ensure test environment
  process.env.NODE_ENV = 'test'

  // Safety guard: refuse to TRUNCATE unless DATABASE_URL clearly points at a
  // test database. Without this, running `pnpm --filter api test` with
  // DATABASE_URL still pointing at the dev DB will wipe every workspace,
  // user, and document in dev. vitest.config.ts already substitutes the dev
  // DB name with a "_test" suffix; this guard is a runtime double-check.
  const dbUrl = process.env.DATABASE_URL ?? ''
  if (!/_test(?:\b|$)/.test(dbUrl) && process.env.ALLOW_DB_TRUNCATE !== '1') {
    const masked = dbUrl.replace(/:[^@]+@/, ':***@')
    throw new Error(
      `Refusing to TRUNCATE the database: DATABASE_URL does not look like a test DB.\n` +
      `Expected the database name to contain "_test" (e.g. ship_shipshape_test).\n` +
      `Got: ${masked || '(unset)'}\n` +
      `To override (NOT RECOMMENDED for the dev DB), set ALLOW_DB_TRUNCATE=1.`
    )
  }

  // Clean up test data from previous runs to prevent duplicate key errors
  // Use TRUNCATE CASCADE which is faster and bypasses row-level triggers
  // (audit_logs has AU-9 compliance triggers preventing DELETE)
  await pool.query(`TRUNCATE TABLE
    workspace_invites, sessions, files, document_links, document_history,
    comments, document_associations, document_snapshots, sprint_iterations,
    issue_iterations, documents, audit_logs, workspace_memberships,
    users, workspaces
    CASCADE`)
})

afterAll(async () => {
  // Close pool only at the very end - vitest handles this via globalTeardown
})
