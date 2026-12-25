# Phase 4 progress

Read this first when resuming. Branch `feat/phase-4-investigator`, started from `2988932` (`main` with Phase 3). Tasks 4.1 to 4.8 only, with a fake model. Task 4.9 and every real model call need a new approval. The model is reached through Groq's free plan, not Claude.

Order: 4.1, then 4.3 (scenarios and labels), then 4.2, 4.4, 4.5 to 4.7, 4.8. The scenarios come before the heuristic and every prompt. A held-out label is never changed after a result was seen.

| Task | Status | Test command | Result | Open points |
|---|---|---|---|---|
| 4.1 Migration 011; deploy, dependency and runbook endpoints; confirmed cause | Done | `npm test -w @sentinel/api -- changesAndRunbooks migration011 access` | Roles, paging, bad input and audit. A Phase 3 database keeps every row | `GET /v1/services/:id/dependencies` is new compared with the contract |
| 4.3 Fault lab with recorded scenarios | Done, before 4.2 | `npm test -w @sentinel/ai-worker -- scenarios`; record again with `node examples/fault-lab/record.js` | 22 development and 33 held-out scenarios, each played once for real | Faults invented by the author of the investigator. Some held-out ones fail in the same way as a development one |
| 4.2 Evidence queries and heuristic report | Next | | | |
