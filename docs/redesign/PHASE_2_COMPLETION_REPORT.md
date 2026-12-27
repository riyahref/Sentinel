# Phase 2 completion report: rollups and scale, tasks 2.1, 2.2, 2.3 and 2.7

Date: 2026-12-26. Branch: `feat/phase-2-scale`, not merged. Started from `81602f3` (`main` with Phase 4). SLOs, burn-rate alerts and tracing (2.4, 2.5, 2.6) were not asked for and don't exist.

## 1. Verdict: CONDITIONAL PASS

Everything is built, and the figures are exact in every test. **Both read targets are missed,** though reads are 12 and 14 times faster. An independent review, CI and a real server are still open.

| Criterion | Result |
|---|---|
| Rollups equal the raw checks: random data, repeats, any order, killed workers, window edges | **Met** |
| Backfill twice, two at once, and during live traffic | **Met** |
| Uptime exact, with the 17.37% case, also from rollups | **Met** |
| N3: service list with 100 services, p95 under 200 ms | **Missed: 229 ms** (before: 2,833 ms) |
| N4: 30-day metrics of one service, p95 under 50 ms | **Missed: 57 ms** (before: 794 ms for the page that held these figures) |
| Workers 1, 2 and 4, three runs each | **Met,** see section 4 |
| Overload: nothing lost, backlog drains | **Met** |
| Two APIs: sign-in, shared limits, live updates, one stopped during traffic | **Met.** 0 of 2,551 requests failed |
| Back to Phase 4 and forward again, gap filled | **Met.** 1,750 five-minute rows were wrong or missing after going back. The new worker repaired all but 2 by itself, the backfill command those 2, and a repeat during traffic found nothing |
| The Phase 4 API on the new schema | **615 of 618 tests.** The other three are about migrations 010 and 011 and assume that no 009 exists yet. They show no change in behaviour |
| Earlier tests, lint, audit, stack, deploy, backup, chaos | **Met,** after a fix that the deploy test made necessary, see section 6 |

## 2. Conditions of every measurement

Intel i5-1235U (12 threads), 16 GB, Windows 11, on mains power, "balanced". Docker 29.10.2 with 12 threads and 7.6 GB. Postgres 16 with default settings, 1 GB limit, fsync on. Redis 7, append-only file flushed every second, 256 MB. Workers and collectors 256 MB each, an API in a container 512 MB. Load generator, system and the user's other programs share the machine. One disk flush takes 2.5 ms (`pg_test_fsync`, fdatasync). **These are results of one laptop, not capacities of a production server.**

## 3. Reads (`npm run test:reads`)

100 services, one check every 30 s for 30 days: **8,640,000 checks**, 2,292 MB with indexes. Rollups: 864,100 five-minute rows (183 MB) and 3,400 daily rows (0.8 MB). Requests go through the API, one at a time. Before and after use the same database.

| p95 (p50) in ms | Before, 60 requests | After, 200 requests |
|---|---|---|
| Service list | 2,833 (2,651) | **229** (188) |
| Service page data | 794 (560) | 24 (17) |
| Metrics, 24 hours, raw checks | - | 21 (15) |
| Metrics, 7 days | - | 39 (26) |
| Metrics, 30 days | - | **57** (40) |

The three attempts, p95 for list and 30 days: 227 ms and not completed; 251 and 67 ms; 229 and 57 ms. A repeat of the second one gave 190 and 63 ms, so the list is close to its target and varies from run to run. After the third I stopped, as agreed.

- **What helped:** reading the raw checks of all services in one pass, switching off Postgres' JIT compiler, which cost 0.4 s for each list, and cheaper day arithmetic.
- **What is left:** sorting about 280,000 latencies for exact 24-hour percentiles, about 100 of 150 ms in the database. Taking those from rollups would meet the target, but you asked for the 24-hour view to stay on raw checks.
- **Between an upgrade and the end of the backfill** the list is slower than before: p95 4,785 ms instead of 2,833. The backfill of all 8.64 million checks took 114 s.
- [Query plans before and after](PHASE_2_QUERY_PLANS.md).

## 4. Load (`npm run test:load`)

**Checks stored per second** from a full stream, 200 services with one rule each, 15 s per run:

| Workers | Runs | Median | Compared with one | CPU of each worker | CPU of Postgres |
|---|---|---|---|---|---|
| 1 | 113, 117, 117 | **117/s** | 1.0 | 0.6 cores | 1.3 cores |
| 2 | 177, 172, 201 | **177/s** | 1.5 | 0.5 cores | 1.7 cores |
| 4 | 266 to 293 | **275/s** | 2.4 | 0.5 cores | 2.6 cores |

**First bottleneck: the way to and from Postgres for each check.** The statements for one check take under 1 ms together, the rollup 0.2 ms of it. But they need about ten round trips and a disk flush. A worker therefore mostly waits, and more workers help. They help less each time, because all commits write to one log: with four, transactions queue for it. The next step would be several checks per commit, not more workers.

**Delay** from the end of a check until it is stored, at half of one worker's capacity (58/s): p50 28 ms, p95 36 ms, slowest 48 ms.

**Overload,** 233/s for 20 s with one worker: the backlog grew to 2,371 and drained in 20 s after the load stopped. The slowest check was stored after 20.7 s. Sent 5,237, stored 5,237, in rollups 5,237, given up 0.

**Collectors** with 1,500 services due every 5 s (300/s), a local target that answers after 10 ms, and two workers: one collector made 50 checks a second, two made 99. That is the limit `MONITOR_MAX_IN_FLIGHT` (50) at one claim per second, not the machine. All checks that were made were stored once.

## 5. Two APIs (`npm run test:scale`)

`compose.scale.yml` is optional, and the default stays at one. Behind nginx, with 50 reads and 5 reported errors a second:

| | Requests | Failed | p95 |
|---|---|---|---|
| Both run | 367 | 0 | 65 ms |
| One stopped (`docker stop`) | 485 | 0 | 57 ms |
| Started again | 994 | 0 | 197 ms |
| The other killed (`docker kill`) | 705 | 0 | 54 ms |

These are the figures of the last run, with the final nginx settings. An earlier one had 0 failures in 2,479 requests. All 232 accepted errors were stored. One sign-in worked on both, sessions were renewed on either, and five wrong passwords were counted together. Live updates arrived from both, over polling and WebSocket, and clients reconnected by themselves. A kill can cut off requests that are in progress; in these runs there were none.

**Long polling needs sticky sessions.** nginx picks the API for `/socket.io/` by the client's address. Behind another proxy, all clients would share one API there.

## 6. Commands and results

| Command | Result |
|---|---|
| `npm run build`, `npm run lint` | Pass |
| `npm audit` | 0 vulnerabilities |
| `npm test` | **1,269 passed, 0 failed.** Run as separate suites in parallel, not as the single command. The first run had 2 failures, see below |
| `npm run test:stack` | Pass, 19 of 19 browser tests, one of them new |
| `npm run test:rollback:rollups` (Phase 4) | Pass. The first attempt lacked an image that `test:stack` builds |
| `npm run test:backup` | Pass |
| `npm run test:deploy` | First run **failed**, then pass, see below |
| `npm run test:chaos` | Pass. 102 kills: 0 of 2,203 checks lost, 0 counted twice, 0 of 200 five-minute rows differ. Checks start at most 1 s late (p95); alerts 1.1 s (p95) |
| `npm run test:reads`, `test:load`, `test:scale` | Sections 3 to 5. `test:reads` exits with an error, because the targets are missed |

**Failures on the way:**
- **The deploy test found a real fault in my new nginx settings.** nginx looked up the API's address only every 10 seconds, so after a deploy it could answer 502 although the API was healthy, and the script then reported a good version as broken. It looks every 2 seconds now, and the script waits up to 15 seconds for nginx. Deploy, stack and scale tests were repeated after that; backup, chaos and rollback tests were not.
- The access test failed, because the new endpoint had no entry in its list of roles. Added.
- The database outage test failed once with "connection refused" while two halves of the API tests ran at the same time. Alone, that half passed (296 of 296). I think that both picked the same free port, but haven't proved it.
- Two rollup tests ran into Jest's limit of 5 s while Docker built images beside them. They pass alone. The limit for this file is 30 s now.

## 7. Deviations

- **Raw checks stay 35 days,** not 14, as you decided. Migration 009 has no `slos`.
- **Daily rows also mark a day as verified.** The design had no way to tell whether a rollup is complete. Readers use raw checks for every day without one.
- **The worker fills the last 35 days by itself** after an upgrade. The command `backfillRollups.js` does it at once, and also corrects days that were verified before.
- **`GET /v1/services/:id/metrics`** returns at most 362 points, not 500.
- **Three tests of migrations 010 and 011 changed,** because 009 is real now.
- **The API finishes its requests before it stops.** Without that, a second one wouldn't help during a restart.

## 8. Known problems

- **Both read targets are missed,** and the list is slower than before until the backfill has finished.
- **Percentiles over 7 and 30 days are estimates** within a histogram slot, and marked `~`.
- **Coverage of backfilled days uses today's check interval.** The interval of that time isn't stored anywhere.
- **The stream keeps about 100,000 checks.** A longer backlog loses the oldest. An alert comes at half of it.
- **Late checks after a rollback:** if Phase 4 stored checks for days that were already verified, run the backfill command once after the upgrade. The last 3 days are checked again without it.
- **A deploy resets `--scale worker=2`** to one, because only the number of APIs is a setting.

## 9. Not verified

- CI for this branch, a real server, and Linux as the host.
- More than 100 services with 30 days of history, more than 4 workers, more than 2 APIs, and several users reading at once.
- Load for longer than about 30 s at a time.
