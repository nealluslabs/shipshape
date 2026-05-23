-- Migration 038: Functional indexes on frequently-filtered JSONB-extracted fields
--
-- The team/grid (sprint board) and my-week (assigned issues) hot paths filter on
-- JSONB-extracted properties: (properties->>'week_number')::int,
-- (properties->>'person_id')::uuid, and (properties->>'assignee_id')::uuid.
-- Without functional indexes, PostgreSQL must extract and cast for every row
-- the workspace+document_type filter matches, regardless of how selective the
-- JSONB filter is.
--
-- These three indexes mirror the existing idx_documents_person_user_id pattern
-- (a functional index on (properties->>'user_id') for person documents) and
-- target the heaviest single queries identified in the Category 4 audit.

-- For team/grid: filter weekly_plan / weekly_retro documents by week number
CREATE INDEX IF NOT EXISTS idx_documents_weekly_week_number
  ON documents (((properties->>'week_number')::int))
  WHERE document_type IN ('weekly_plan', 'weekly_retro');

-- For team/grid: join weekly_plan / weekly_retro documents on person_id
CREATE INDEX IF NOT EXISTS idx_documents_weekly_person_id
  ON documents (((properties->>'person_id')::uuid))
  WHERE document_type IN ('weekly_plan', 'weekly_retro');

-- For my-week (assigned issues) and the issues list: filter by assignee
CREATE INDEX IF NOT EXISTS idx_documents_issue_assignee_id
  ON documents (((properties->>'assignee_id')::uuid))
  WHERE document_type = 'issue';
