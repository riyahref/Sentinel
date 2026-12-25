# Implementation roadmap

Six phases. Each can be released alone and leaves Sentinel better than before. Tasks are in [TASK_BREAKDOWN.md](TASK_BREAKDOWN.md).

```mermaid
flowchart LR
  P0[0 Correct and safe] --> P1[1 Reliable pipeline]
  P1 --> P2[2 SLOs and tracing]
  P1 --> P3[3 Error issues]
  P3 --> P4[4 Investigator]
  P2 -.->|richer evidence, optional| P4
  P4 --> P5[5 Extras]
```

| Phase | Class | Customer value | Engineering impact | Complexity |
|---|---|---|---|---|
| 0 Correct and safe | Essential | High | Medium | Low to medium |
| 1 Reliable pipeline | Essential | High | High | Medium |
| 2 SLOs and tracing | Advanced | Medium | Medium | Medium |
| 3 Error issues | Advanced | High | Medium | Medium |
| 4 Investigator | Advanced | High | High | High |
| 5 Extras | Optional | Medium | Medium | Mixed |

**Short on time?** Do 0, 1, 3 and 4.

**Definition of done for every phase:** acceptance criteria pass in CI; migrations are tested on a copy of old data; the previous version runs on the new schema or the exception is documented; docs and runbook are updated; the release runs for 24 hours without a new dead-letter or 5xx alert.

## Phase 0: Correct and safe

| | |
|---|---|
| **Objective** | Numbers can be trusted and the app can be exposed to the internet |
| **Features** | Correct uptime and `UNKNOWN`; input validation; service edit and delete; sessions, roles and login limits; guarded HTTP client; authenticated sockets; working production build and gated deploy; backups |
| **Modules affected** | `api` (services, auth, rules, errors, sockets), `collector`, `dashboard` (auth, API client), `worker` (rule config), Compose, nginx, CI |
| **New modules** | `packages/platform` with the guarded HTTP client and logger; session and audit repositories; migration runner |
| **Depends on** | Nothing. A live demo needs Q1 answered |
| **Database** | Migration 007 |
| **API** | [API_CONTRACTS.md](API_CONTRACTS.md) section 2 |
| **Tests** | Regressions for E1-E6, E8, E15 and E16; access test for every route; blocked-address table; first browser test |
| **Security** | T1-T8 and T14-T18 |
| **Acceptance** | E5 returns 17.37%. A forged token gets 401. Old refresh tokens fail. Metadata addresses are refused at creation, redirect and connect time. A new clone reaches a working dashboard through nginx. A backup is restored into an empty database. Production refuses to start with the default admin password |
| **Risks** | Everyone signs in again once. Stricter validation may reject values accepted before |
| **Rollback** | Previous image; the schema only adds |

## Phase 1: Reliable pipeline

| | |
|---|---|
| **Objective** | Nothing accepted is lost, repeated or silent |
| **Features** | Database scheduling; stream recovery and dead-letters; transactional ingestion; job queue; notification retries; incident lifecycle; key rotation; rule screen; metrics; retention |
| **Modules affected** | `collector`, `worker` and `notifier` internals, API incidents and keys, dashboard |
| **New modules** | Stream consumer, job queue and metrics in `packages/platform`; incident manager in `worker` |
| **Depends on** | Phase 0 |
| **Database** | Migration 008 |
| **API** | Section 3 |
| **Tests** | Real Postgres and Redis; kill the worker at each step; database and Slack outage; 3 collectors with 3 workers |
| **Security** | T9; log redaction test |
| **Acceptance** | 100 random worker kills: 0 lost and 0 doubled checks. E10 gives 0 duplicates in 20 runs. All notifications arrive after a 10-minute channel outage. A poison message is dead-lettered and later messages continue |
| **Risks** | Switching notification paths could miss or repeat alerts |
| **Rollback** | Follow the order in the migration document; the notifier can read both paths for one release |

## Phase 2: SLOs and tracing

Built after phase 4, and only in part: rollups, the metrics endpoint, the load test, and a scale-out test with two APIs. SLOs, burn-rate alerts and tracing are not built.

| | |
|---|---|
| **Objective** | Show impact, and make Sentinel itself observable |
| **Features** | Rollups; metrics endpoint; SLOs; burn-rate rule; traces from collector to notifier |
| **Modules affected** | `worker`, `api`, `dashboard`, logger |
| **New modules** | Rollup, SLO and tracing modules |
| **Depends on** | Phase 1 ingestion transaction |
| **Database** | Migration 009 and a backfill |
| **API** | Section 4 |
| **Tests** | Rollups equal raw data for random inputs; burn-rate timing; one trace crosses every service |
| **Security** | `/metrics` not reachable from outside |
| **Acceptance** | Rollup totals match raw exactly; p95 estimate falls in the correct slot; N3 and N4 met |
| **Risks** | Backfill counting checks twice |
| **Rollback** | Read from raw checks through a setting |

## Phase 3: Error issues

Built directly after phase 1. Phase 2 is postponed.

| | |
|---|---|
| **Objective** | Turn a stream of errors into a short list of problems |
| **Features** | Fingerprints, issues, regression, priority, releases |
| **Modules affected** | API error ingest, SDK (optional fields), dashboard |
| **New modules** | Fingerprint module; issue service |
| **Depends on** | Phase 1 |
| **Database** | Migration 010 |
| **API** | Section 5 |
| **Tests** | At least 100 labelled error pairs; 50 parallel first events create one issue; old SDK still works |
| **Security** | Size limits; plain-text display |
| **Acceptance** | At least 95% precision and 80% recall on the labelled pairs. **Precision missed:** 90.9% and 75.0%, accepted by the owner; 91.9% and 81.0% on a new set after the review |
| **Risks** | Grouping too much hides bugs, which is why precision has the higher bar |
| **Rollback** | Back to phase 1. Events are still stored; the backfill groups them after rolling forward |

## Phase 4: Investigator

| | |
|---|---|
| **Objective** | Explain incidents with evidence, and prove how often that works |
| **Features** | Deploys, dependencies, runbooks, heuristic report, agent, feedback, evals |
| **Modules affected** | `worker` (enqueue), `api`, `dashboard` |
| **New modules** | `packages/ai-worker`; `examples/fault-lab`; eval runner |
| **Depends on** | Phases 1 and 3 |
| **Database** | Migration 011 |
| **API** | Section 6 |
| **Tests** | Scripted fake model for every stop reason and limit; eval suite |
| **Security** | T10-T13; injection cases |
| **Acceptance** | The **preview** stage of the eval gate in [TESTING_AND_EVALUATION_STRATEGY.md](TESTING_AND_EVALUATION_STRATEGY.md) passes. The "recommended" stage can follow later. With the provider blocked, alerts and heuristic reports still work |
| **Risks** | The agent may not beat the heuristic. Then the heuristic ships alone, and the result is reported honestly |
| **Rollback** | `AI_ENABLED=false`, or the Phase 3 version, which works with the new tables |

Build it in two releases: **4a** deploys, dependencies, runbooks and heuristic report, which use no model. **4b** agent and evals.

## Phase 5: Extras

Four independent items: postmortem draft, status page, email and webhook channels, semantic merge suggestions. An MCP server is a fifth, once its token design is agreed.

| | |
|---|---|
| **Objective** | Extend what already works |
| **Modules affected** | `api`, `ai-worker`, `notifier`, `dashboard` |
| **New modules** | One per item |
| **Depends on** | Phase 4 for MCP and postmortems; phase 3 for merges; phase 1 for channels and status page |
| **Database** | Migration 012 |
| **API** | Section 7 |
| **Tests** | Per item; merge precision of at least 95% on 200 suggested merges |
| **Security** | Webhook signing and guarded client; public page shows no URLs |
| **Acceptance** | Each item has its own gate and ships alone |
| **Risks** | Merging hides a separate bug, which is why merges are approved and reversible |
| **Rollback** | A setting per item |
