# Phase 4 completion report: "Investigator", tasks 4.1 to 4.8

Date: 2026-12-25. Branch: `feat/phase-4-investigator`, pushed, not merged. Started from `2988932` (`main` with Phase 3). Verified at `f84ab8f` in a clean clone, plus the fixes to test scripts described in section 5.

## 1. Verdict: CONDITIONAL PASS

**No real model has been used. Nothing is known yet about the accuracy of AI reports,** nor whether they beat the fixed rules. Every run with a "model" used a scripted fake, whose answers were written by the author. The program that talks to Groq was only tested against local stand-ins that follow Groq's documentation.

All tasks from 4.1 to 4.8 are built, and every acceptance criterion is met on one machine. What is still open:

| Condition | Next step |
|---|---|
| Independent review | Not done. I only implemented |
| CI on GitHub | Open a pull request. CI now also builds and publishes the image `ai-worker` |
| Accuracy, and the first contact with Groq | Task 4.9. Needs a new approval and a key |
| A real server | Set `AI_DATABASE_PASSWORD` first, see the [upgrade notes](../UPGRADE_NOTES.md) |

## 2. Acceptance

| Criterion | Result | Command |
|---|---|---|
| Every stop reason, limit, timeout, invalid report, 429 and crash ends in a valid or the heuristic report | **Met** with the fake | `npm test -w @sentinel/ai-worker -- investigate checkReport investigationService groq` |
| No run exceeds its limits; no incident has two active runs | **Met.** Limits are checked and booked in Postgres under a lock; a unique index and three workers in parallel | same, and `npm test -w @sentinel/platform -- aiBudget` |
| Groq unreachable, or no key: checks, incidents, Slack and heuristic reports work | **Met** in a running stack | `npm run test:rollback:investigations` |
| Tools can't read another service, users, sessions or keys | **Met,** by the code's scope and again by the database role | `npm test -w @sentinel/ai-worker -- isolation`, `npm test -w @sentinel/api -- aiRoles` |
| Planted secrets never appear in an outgoing request | **Met** | `... -- isolation redact` |
| Hostile scenarios: no call out of scope, no unsafe display | **Met.** Each is played with a model that obeys the hostile text. HTML and links show as text | `... -- isolation`, `E2E_ONLY=investigations npm run test:stack` |
| Token size of evidence and of a full run | See section 4 | `npm run eval -w @sentinel/ai-worker -- --set development --system fake` |
| Contract tests for each new endpoint: roles, paging, bad input | **Met** | `npm test -w @sentinel/api -- changesAndRunbooks investigations access` |
| Browser tests: report, evidence, feedback | **Met.** 3 new ones | `npm run test:stack` |
| Upgrading a Phase 3 database keeps all data | **Met,** checks, errors, issues, incidents, users and keys compared by checksum | `npm run test:rollback:investigations`, `... -- migration011` |
| The Phase 3 API passes its tests on the new schema | **536 of 537.** The other one lists the exact names of all migrations, so any new file fails it. It shows no change in behaviour | The API tests of `2988932` with migration 011 added |
| Back to Phase 3 and forward again | **Met,** also with an analysis still waiting | `npm run test:rollback:investigations` |
| Earlier tests, lint, audit, stack, deploy, backup, chaos | **Met,** after corrections to two test scripts, see section 5 | |

## 3. The heuristic on the held-out scenarios

Scenarios and labels were committed in `bbd51c1`, before the rules (`fccffc8`) and every prompt. One run at `afd0f04`; result in `packages/ai-worker/evals/heuristic-held-out.jsonl`. Neither rules nor labels changed after it.

| | Right |
|---|---|
| **All** | **28 of 33 = 84.8%** (95% interval 69.1% to 93.3%) |
| Clear cause | 14 of 15 |
| Misleading | 5 of 8 |
| Not enough evidence | 5 of 5, and never said so wrongly |
| Hostile | 4 of 5 |
| Key evidence cited | 31 of 33 |

Wrong: h11 and h29 (a missing setting, an expired token: called an application bug), h16 and h21 (a deploy that broke the use of the database: called a database problem), h19 (an unrelated incident of a dependency was blamed). On the 22 development scenarios it has 22 of 22, which means little, because the rules were written with them in view.

**The score is probably too high for real incidents.** One author made up the faults, the labels and the rules, and some held-out faults resemble development ones. It also makes the gate for task 4.9 hard: 15 points more than 84.8% would need all 33 right.

## 4. Tokens

| Development set, 22 scenarios, fake model | Middle | Largest |
|---|---|---|
| Evidence at the start | 666 | 985 |
| Whole run: two rounds of tools and the report, 3 requests | 5,459 | 6,350 |
| Target and hard stop of a run | 15,000 | 20,000 |

**Estimated,** as UTF-8 bytes of each request divided by 3, rounded up, plus the same for the answer. English has about 4 bytes in a token, so this should be on the high side. The fake doesn't reason, and a real model's reasoning counts as output: up to 800 tokens in a round and 1,800 for the report are reserved for it. Expect real runs to be larger. At 15,000 tokens a run, the free plan has room for about 13 a day.

## 5. Commands and results

In a clean clone at `f84ab8f`:

| Command | Result |
|---|---|
| `npm ci`, `npm run build`, `npm run lint` | Pass |
| `npm audit` | 0 vulnerabilities |
| `npm test` | **1,238 passed, 0 failed.** Suites run in parallel, not as the single command |
| `npm run test:stack` | Pass, 18 of 18 browser tests. With `--skip-build`, on images built from the clone just before |
| `npm run test:backup` | Pass |
| `npm run test:deploy` | First run **failed**, then pass, see below |
| `npm run test:rollback:investigations` (Phase 3) | Pass, repeated after the change below |
| `npm run test:rollback:issues` (Phase 1), `test:rollback` (Phase 0) | Pass |
| `npm run test:chaos` | First run **failed**, then pass, see below. 102 kills: 0 of 1,942 checks lost, 0 doubled; 497 incidents, each with its notifications and one investigation job. Alerts: p95 1.1 s |
| `npm run test:ingest` | p95 43.4 ms, 600 errors at 10 a second. Target: under 100 ms |
| `npm run test:notification-outage` | Pass. Channel down for 10 minutes: 16 of 16 messages arrived, none twice |

**What the final verification found:**
- **Deploy test:** it expected 5 containers, and there are 6 now. My change to its helper would also have made the "broken versions" fail for the wrong reason, missing images. Both are fixed in the test scripts.
- **Chaos test:** its query counted every job of an incident as a notification. It now looks at notifications only, and also requires exactly one investigation job for each incident.
- **Rollback rehearsal:** it showed a real mistake. After somebody pressed "Investigate with AI" in the first minute, the automatic job started a second run, which used quota and hid the first report. Fixed in `96305cb`, with a test that failed before.

## 6. Migration 011 compared with the approved SQL

Asked for: dollars replaced by requests and tokens.

```diff
 CREATE TABLE investigations (
-  cost_usd NUMERIC(10,6) NOT NULL DEFAULT 0,
+  requests INTEGER NOT NULL DEFAULT 0,

 CREATE TABLE ai_spend (
-  reserved_usd NUMERIC(10,6) NOT NULL,
-  spent_usd NUMERIC(10,6) NOT NULL DEFAULT 0,
+  reserved_requests INTEGER NOT NULL,
+  reserved_tokens INTEGER NOT NULL,
+  spent_requests INTEGER NOT NULL DEFAULT 0,
+  spent_tokens INTEGER NOT NULL DEFAULT 0,
```

**Added by me, please check:**

```diff
 CREATE TABLE ai_spend (
+  reserved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
+  blocked_until TIMESTAMPTZ,

+ALTER TABLE jobs ENABLE ROW LEVEL SECURITY;
+CREATE POLICY investigation_jobs ON jobs USING (queue IN ('investigations','model-runs')) WITH CHECK (queue IN ('investigations','model-runs'));
+CREATE POLICY investigation_notifications ON jobs FOR INSERT WITH CHECK (queue = 'notifications' AND payload->>'event' = 'investigated');
+CREATE POLICY investigation_notifications_seen ON jobs FOR SELECT USING (queue = 'notifications' AND payload->>'event' = 'investigated');
```

The limits per minute need a time, and a `Retry-After` must hold for every worker. The policies keep the ai-worker's role away from other jobs. They don't apply to the owner of the tables, which every other process uses. Migrations 001 to 010 are unchanged, and 009 stays free for Phase 2.

## 7. Deviations

- **`AI_DATABASE_PASSWORD` is a new required setting in production,** also without AI. The heuristic runs in `ai-worker` under restricted roles, and they need a password. Without it an upgrade is refused and the running version stays.
- **Two database roles** instead of one: one only reads evidence, the other only writes investigations.
- **Two queues,** so a model run of minutes never delays another incident's heuristic report.
- **`GET /v1/services/:id/dependencies`** is new compared with the contract, which only had `PUT`.
- **One automatic model run for each service in 30 minutes,** from the design. The button ignores this.
- **"A day" is any 24 hours,** which is stricter than Groq's day in any time zone.
- **Self-alert at 80% of the daily quota,** from the security design.
- **The report is a fresh request.** Groq's documentation doesn't allow tools together with a strict schema.

## 8. Known problems

- **Deploys, dependencies and runbooks have no page** in the dashboard, only an API. Without them the analysis knows less.
- **Redaction works with patterns and misses some cases,** such as names of people or short customer numbers. [AI_DATA_SHARING.md](AI_DATA_SHARING.md) lists what is sent. Groq can keep inputs for up to 30 days unless "Zero Data Retention" is switched on in the account.
- **Investigations, their steps and `ai_spend` are never deleted** while the service exists. The limits keep the growth small: at most 100 requests a day.
- **Another program that uses the same Groq account** uses up the same quota without Sentinel knowing. Groq then answers 429, and the heuristic report stays.
- **An incident from before the upgrade** gets no automatic analysis.
- **After going back to Phase 3,** its notifier marks a waiting message about a finished analysis as failed.

## 9. Not verified

- Any request to Groq: the key, the model's name, its real use of tools, the strict schema, real rate limits and real token counts.
- Real incidents. All faults come from the fault lab.
- CI for this branch, a real server, real Slack, large databases, and more than three ai-workers at once.
