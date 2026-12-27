# Phase 1 completion report: "Reliable pipeline"

Date: 2026-12-25. Branch: `feat/phase-1-reliable-pipeline`, pushed, not merged. Started from `21098c9` (`main` with Phase 0). Verified at `269ca67` from a clean clone; later commits change only documents.

## 1. Verdict: CONDITIONAL PASS

All 13 tasks are done and every acceptance criterion is met on one machine. The conditions need a person, a server or an account:

| Condition | Next step |
|---|---|
| Separate review of this branch | The owner's reviewer. No review ran during the implementation, by the owner's decision |
| Upgrade of a real installation | Read the [upgrade notes](../UPGRADE_NOTES.md). **The new worker deletes old history from its first minute**, so export first |
| CI on GitHub | Open a pull request. The workflows have not run for this branch |
| A real Slack message and a real heartbeat service | `notifications.js test`, and `HEARTBEAT_URL` |
| 24 hours of observation | Leave a test server running and read the logs and self-alerts |

## 2. Acceptance

| Criterion | Result | Command |
|---|---|---|
| 100 random worker kills: 0 lost, 0 doubled | **Met.** 102 kills (after read 23, inside the transaction 32, after commit 22, after acknowledge 25): 0 of 2407 checks lost, 0 doubled, 0 dead letters | `npm run test:chaos` (seed 494571) |
| 3 collectors with 3 workers: nothing scheduled runs twice | **Met.** 2407 scheduled times, 2407 claims, 2407 requests, 2407 results | same run |
| E7, E9, E11, E12, E13, E14 fixed | **Met.** Each has a test that failed first. No `test.failing` and no skipped test remains | `npm test` |
| E10: 0 duplicates in 20 runs | **Met**, 0 in 20 | `npm test -w @sentinel/worker -- incidentRace` |
| Every notification arrives after a 10-minute outage | **Met**, with 10 real minutes: 50 attempts refused, then 16 of 16 deliveries sent for 12 incidents, 0 missing, 0 repeated, the last one 227 s after the channel was back | `npm run test:notification-outage` |
| Poison message goes to the dead letters, later ones continue | **Met** | `npm test -w @sentinel/platform -- streamConsumer` |
| N1: p95 under 5 s | **Met.** At most 1 s with 118 services; at most 2 s during the kills. Upper end of a histogram bucket | `npm run test:chaos` |
| N2: p95 under 30 s | **Met.** 1.2 s, slowest 1.2 s, over 36 notifications to a local server | `npm run test:chaos` |
| N9: at least 80% of statements | **Met.** Worker 90.5%, collector 95.7%, notifier 83.0%. Before: 72.2%, 69.2%, 55.8% | Jest with `--coverage` |
| Going back to Phase 0 and forward again | **Met**, with the real Phase 0 images on a throwaway server | `npm run test:rollback` |

## 3. Other results from the clean clone

| Command | Result |
|---|---|
| `npm ci`, `npm run build`, `npm run lint` | Exit 0 |
| `npm test` | 707 pass, 0 fail, 0 skipped: API 367, platform 187, worker 84, collector 28, notifier 26, test safety 14, SDK 1. The suites were started in parallel, not with the single command |
| `npm audit` | 0 vulnerabilities |
| `npm run test:stack` | Pass, with 13 of 13 browser tests (10 from Phase 0) |
| `npm run test:deploy` | Pass: three bad versions, each followed by the previous one |
| `npm run test:backup` | Pass, restored in 16 s |

**Runs that failed during the final verification, and why**
- `test:rollback` failed once before any Sentinel step, because the DNS name of Alpine's package server could not be resolved. The next run passed.
- 23 of 26 notifier tests failed once, when I ran them while six images were being built and loaded: the setup took longer than Jest's 5 seconds. Alone they passed 3 times out of 3. On a very busy machine this can happen again.

## 4. Tasks

| Task | Commit |
|---|---|
| 1.1 Migration 008 | `5c6625e` |
| 1.2 Stream consumer and dead letters | `0ca53fd`, `262e672`, `269ca67` |
| 1.3 Job queue | `def51e9` |
| 1.4 Ingestion transaction | `e93ea07` |
| 1.5 Incident manager | `3f05892` |
| 1.6 Notifier with retries | `25e6f66` |
| 1.7 Collector scheduling | `25d8ffa` |
| 1.8 API keys per service | `4425c47` |
| 1.9 Incident endpoints and live events | `dec7109` |
| 1.10 Dashboard | `0ac104f` |
| 1.11 Metrics, `/readyz`, heartbeat | `dea5784` |
| 1.12 Maintenance loop | `48ebf78` |
| 1.13 Chaos and rollback tests | `f95f029` and the commits up to `269ca67` |

The commands and results per task are in [PHASE_1_PROGRESS.md](PHASE_1_PROGRESS.md).

**Phase 0 leftovers:** worker and collector survive a Postgres outage; one "resolved" per incident; 5 checks per address, not per name; `?host=` in `DATABASE_URL` is recognised.

## 5. Problems the tests found in this phase's own work

- **Good checks went to the dead letters.** The first chaos run lost 226 of 1694 checks this way. Redis counts a delivery for everything read together, so neighbours of a crash used up their 5 attempts. The consumer now counts attempts per message (`262e672`).
- **A backup could not be restored.** The notifier now holds database connections, so Postgres refused to rename the database. `restore.sh` stops it too (`8225581`).

## 6. Changes and deviations

- **Database:** migration 008 only, and it only adds. Migrations 001 to 007 are unchanged. No old column was removed.
- **Dependency:** `prom-client` only.
- **Owner's decisions** that override the documents (35 days of checks, no rollups or SLOs, backoff, optional heartbeat) are in the documents.
- **Added to the design:** the attempt counter `attempts:<group>:<stream>` in Redis; in 1.12, a repair for services that Phase 0 created during a rollback; `npm run test:rollback`.
- **`/metrics` and `/readyz`** have a port of their own per service, and nginx answers 404 for both.
- **The weekly Slack test message is on by default,** as designed. `WEEKLY_TEST_MESSAGE=false` stops it.
- **The worker can now reach the internet** (network `egress`), which the heartbeat needs.

## 7. Known problems

- **A notification can arrive twice** if the notifier dies after Slack accepted it and before that is stored. Slack offers no way to prevent it.
- **A collector that dies loses the checks it had taken** and not finished. They run again at their next time and show as missing coverage.
- **The limit of 5 checks per address holds for each collector,** so three collectors allow 15.
- **After going back to Phase 0,** waiting notifications rest until you go forward, and keys created by Phase 1 don't work, except the first key of each service.
- **Maintenance and migrations need a direct connection to Postgres,** not a transaction-pooling proxy.
- **Overdue backups are noticed only after a first one was recorded** by the new version.
- From Phase 0, unchanged: after a role change or logout, reading works for up to 15 minutes; a target change by a late DNS answer can still open a connection to an approved address after the timeout; deleting a service during a migration could deadlock; the dashboard loads fonts from Google; `scripts/verify/verify_phase5.ts` and `verify_phase6.ts` are broken; old secrets stay in the Git history.

## 8. Not verified

- CI, image publishing and the deploy workflow on GitHub for this branch.
- A real server, domain, certificate and off-host backup storage.
- Real Slack, including its real rate limits, and a real heartbeat service.
- Running for 24 hours, more than 140 services, or retention on a large database.
- Upgrading a real installation. Only databases made by tests were upgraded.
- Collectors or workers on several machines. They ran as separate processes on one.
- Browsers other than Chromium.
