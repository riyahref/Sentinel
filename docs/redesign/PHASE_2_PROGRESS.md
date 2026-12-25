# Phase 2 progress (rollups and scale)

Read this first when resuming. Branch `feat/phase-2-scale`, started from `81602f3` (`main` with Phase 4).

**Scope, set by the owner:** tasks 2.1, 2.2, 2.3 and 2.7 only, a scale-out test and `docs/SYSTEM_DESIGN.md`. No SLOs, burn-rate alerts or tracing. Migration 009 holds only the two rollup tables. Raw checks are kept for 35 days. The final polish round (real Groq requests, README, demo) comes later and is not started.

**How the figures stay exact:** a daily row exists only for a finished day whose 5-minute rows were compared with the raw checks. Readers use the rollups of a day only when that row exists, and read raw checks for everything else, always including today. So a gap after a rollback costs speed, never correctness.

| Task | Status | How to check |
|---|---|---|
| 2.1 Migration 009, rollup in the ingestion transaction | Written, tests pass | `npx jest rollups crash` in `packages/worker` |
| 2.2 Daily rollup, backfill | Written, tests pass | same; `npm run backfill-rollups` in `packages/worker` |
| 2.3 Metrics endpoint, service list, charts | Written, tests pass; being measured | `npx jest metrics uptime` in `packages/api`; `npm run test:reads` |
| 2.7 Load test | Script written, not run | `npm run test:load` |
| Two APIs behind nginx | Written, not run | `npm run test:scale` |
| Going back to Phase 4 and forward | Script written, not run | `npm run test:rollback:rollups` |
| `docs/SYSTEM_DESIGN.md`, completion report | Not started | |
