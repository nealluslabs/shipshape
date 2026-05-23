import { beforeAll, afterAll } from 'vitest'
import { pool } from '../db/client.js'

// Test setup for API integration tests
// This runs before all tests in each test file

beforeAll(async () => {
  // Ensure test environment
  process.env.NODE_ENV = 'test'

  // Safety guard: refuse to TRUNCATE if DATABASE_URL is not clearly a test DB.
  // Previously this setup ran an unconditional TRUNCATE against whatever
  // DATABASE_URL pointed at — which, when developers run `pnpm test` against
  // the dev .env.local, wiped the seeded dev DB and silently broke every
  // probe / e2e session relying on `dev@ship.local` and the 'Welcome to Ship'
  // seed wiki. Allow an explicit escape hatch for intentional non-standard
  // test DB names via ALLOW_DB_TRUNCATE=1.
  const dbUrl = process.env.DATABASE_URL ?? ''
  if (!/_test\b|_test$|test_/.test(dbUrl) && process.env.ALLOW_DB_TRUNCATE !== '1') {
    const masked = dbUrl.replace(/:[^@]+@/, ':***@')
    throw new Error(
      `[test/setup.ts] Refusing to TRUNCATE: DATABASE_URL does not look like a test DB ` +
      `(must contain "_test"). Got: "${masked}". ` +
      `Point DATABASE_URL at a dedicated test database before running the suite, ` +
      `or set ALLOW_DB_TRUNCATE=1 only if you intentionally know what you're truncating.`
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
