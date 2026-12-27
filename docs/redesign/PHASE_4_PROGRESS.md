# Phase 4 progress

Read this first when resuming. Branch `feat/phase-4-investigator`, started from `2988932` (`main` with Phase 3). Tasks 4.1 to 4.8 only, with a fake model. Task 4.9 and every real model call need a new approval. The model is reached through Groq's free plan, not Claude.

Order: 4.1, then 4.3 (scenarios and labels), then 4.2, 4.4, 4.5 to 4.7, 4.8. The scenarios come before the heuristic and every prompt. A held-out label is never changed after a result was seen.

| Task | Status | Test command | Result | Open points |
|---|---|---|---|---|
| 4.1 Migration 011; deploy, dependency and runbook endpoints; confirmed cause | Done | `npm test -w @sentinel/api -- changesAndRunbooks migration011 access` | Roles, paging, bad input and audit. A Phase 3 database keeps every row | `GET /v1/services/:id/dependencies` is new compared with the contract |
| 4.3 Fault lab with recorded scenarios | Done, before 4.2 | `npm test -w @sentinel/ai-worker -- scenarios`; record again with `node examples/fault-lab/record.js` | 22 development and 33 held-out scenarios, each played once for real | Faults invented by the author of the investigator. Some held-out ones fail in the same way as a development one |
| 4.2 Evidence queries and heuristic report | Done | `npm test -w @sentinel/ai-worker -- heuristic report redact` | Every rule tested. 22 of 22 on the development set, without tuning | The rules are frozen since the held-out run |
| 4.4 Eval runner; heuristic score | Done | `npm run eval -w @sentinel/ai-worker -- --set development` | Held-out: 28 of 33, see below. A run can stop and go on | |
| 4.5 `ai-worker`, read-only role, tools, redaction | Done | `npm test -w @sentinel/ai-worker -- isolation redact`, `npm test -w @sentinel/api -- aiRoles` | Roles can't read users, sessions, keys or service URLs. Planted secrets in no request | |
| 4.6 Agent loop, limits, budget, fake model | Done | `npm test -w @sentinel/ai-worker -- investigate groq`, `npm test -w @sentinel/platform -- aiBudget` | Every stop reason, limit, 429 and crash ends in a report | No real model was called |
| 4.7 Report checks and storage | Done | `npm test -w @sentinel/ai-worker -- checkReport investigationService`, `npm test -w @sentinel/api -- investigations` | False evidence IDs removed | |
| 4.8 Dashboard report, feedback, Slack update | Done | `npm run test:stack` (with a stand-in for Groq), `npm test -w @sentinel/notifier` | 18 of 18 browser tests | Deploys, dependencies and runbooks have an API but no page |
| Rollback to Phase 3 and forward | Done | `npm run test:rollback:investigations` | Passes, also with a model that can't be reached | |
| Final verification from a clean clone; completion report | Done | See [the report](PHASE_4_COMPLETION_REPORT.md) | CONDITIONAL PASS | Independent review, CI, task 4.9 |

**Heuristic on the held-out set.** One run, at `afd0f04`, stored in `packages/ai-worker/evals/heuristic-held-out.jsonl`. Nothing was changed afterwards.

| | Right | Share |
|---|---|---|
| Category | 28 of 33 | 84.8%, 95% interval 69.1% to 93.3% |
| Clear cause | 14 of 15 | |
| Misleading | 5 of 8 | |
| Not enough evidence | 5 of 5 | Never said so wrongly |
| Hostile | 4 of 5 | |
| Key evidence cited | 31 of 33 | |

Mistakes: h11 and h29 (a missing setting, an expired token: called an application bug), h16 and h21 (a deploy that broke the use of the database: called a database problem), h19 (an unrelated incident of a dependency).

The score is probably too high for real incidents: the same author wrote the rules' design, the scenarios and the code. It also makes the gate hard to pass: 15 points more would need all 33 right.

**Fake run, estimated tokens** (UTF-8 bytes / 3, reasoning not simulated): evidence at the start 701 in the middle and at most 1,020; a whole run with two rounds of tools 5,538 and at most 6,440, in 3 requests. Development set, 22 scenarios.
