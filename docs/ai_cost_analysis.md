# AI Cost Analysis

This project used AI assistance for codebase comprehension, audit planning, implementation review, documentation, and deployment troubleshooting. I treated AI output as a starting point, not a source of truth: measurements, branch state, database state, and final claims were checked against local commands, generated artifacts, and source files.

## Tools Used

| Tool | Primary use |
|---|---|
| Codex | Codebase exploration, audit measurement support, documentation review, branch/worktree guidance, deployment debugging |
| Claude | Parallel category implementation planning, code-change assistance, improvement write-ups |
| ChatGPT-style review | Clarifying requirements, refining submission language, sanity-checking tradeoffs |

## Cost / Usage Estimate

I do not have exact token-level billing for every AI-assisted session, so the dollar amount below is an estimate rather than an exact accounting.

| Metric | Estimate |
|---|---|
| Total AI-assisted work time | 25-35 hours |
| Direct AI spend | Approximately **$80-$140**, using rough Anthropic-style estimates based on heavy Claude-session usage across audit, implementation, and documentation work; exact token billing was not available from the local environment |
| Highest-use phases | Audit baselining, category improvement planning, Cat 8 probe design, deployment troubleshooting, final documentation review |
| Human verification required | High: all audit numbers, branch state, database state, test results, and deployment behavior needed direct confirmation |

## Effectiveness

AI was most useful for turning a broad, multi-category production audit into smaller executable tasks. It helped map the monorepo, connect frontend/API/database/WebSocket behavior, identify likely bottlenecks, and convert measurement requirements into repeatable commands and documentation.

AI was also helpful as a reviewer. It caught inconsistencies between the baseline audit, improvement write-ups, Cat 8 probe outputs, and deployment runbook. This was especially useful once the work split across many branches and worktrees.

## Limitations

AI struggled most when local environment state mattered. Branch/worktree context, seeded database state, Postgres credentials, stale generated files, and benchmark conditions all had to be verified directly because they changed between sessions.

Some early suggestions were too broad or assumed the wrong runtime context. For example, deployment work needed to be separated from Cat 8 security work, and the probe's dependency CVE scan had to be documented as a lockfile-based local/CI check rather than something that queries the deployed server.

## Lessons Learned

The best workflow was to use AI for hypotheses and structure, then confirm every claim with source inspection or command output. I learned to keep stronger separation between audit baselines, improvement proofs, category evidence branches, and the final integrated `master` branch that actually gets deployed.

For future projects, I would keep a stricter run log from the beginning: branch name, command, timestamp, dataset, environment variables, and output artifact for every measurement. That would reduce confusion and make final reporting easier.
