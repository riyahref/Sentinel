# Phase 1 progress

Read this first when resuming. Branch `feat/phase-1-reliable-pipeline`, started from `21098c9` (`main` with Phase 0). The owner's decisions of 2026-12-24 override the documents, and the documents were changed to match.

**Decisions that override the documents:** raw checks are kept 35 days; no rollups, SLOs or tracing; backoff waits `base/2` plus a random 0 to `base/2`; `prom-client` is the only new package; the external heartbeat is optional and off; no old column is removed. The Phase 0 leftovers are fixed here: Postgres outages in worker and collector, one "resolved" per incident, 5 checks per address, `?host=` in `DATABASE_URL`.

| Task | Status | Commit | Test command | Result | Open points |
|---|---|---|---|---|---|
| 1.1 Migration 008 | Done | see log | `npx jest src/db` in `packages/api`; whole API suite | A Phase 0 database with checks, an open incident and keys keeps every value. The Phase 0 API passes all its tests on the new schema | The SQL is the approved text plus a first line that locks `services` |
| 1.2 Stream consumer | Done | see log | `npx jest streamConsumer` in `packages/platform`; `npx jest recovery deadLetters` in `packages/worker` | E7, E9 and the poison message: all three failed on the old loop and pass now. An outage uses up no deliveries | A restarted worker continues its own messages at once; another one takes over after 60s. Dead letters: `npm run dead-letters -w @sentinel/worker -- list` |
| 1.3 Job queue | Done | see log | `npx jest jobs` in `packages/platform` | An owner whose lease expired can't finish the job; two runners never share a job; 8 attempts span 31.75 to 63.5 minutes; `Retry-After` only lengthens a wait; a result is stored after a database outage | |
| 1.4 Ingestion transaction | Done | see log | `npx jest ingestion crash databaseOutage incidentRace` in `packages/worker` | A real worker process killed after the read, inside the transaction, after the commit and after the acknowledgement: 0 lost, 0 repeated, one incident and one notification. With its own Postgres container stopped, the worker keeps running and stores all 21 checks afterwards | Checks older than 10 minutes are stored without alerting, as designed |
