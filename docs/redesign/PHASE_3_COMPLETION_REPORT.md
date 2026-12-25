# Phase 3 completion report: "Error issues"

Date: 2026-12-25. Branch: `feat/phase-3-error-issues`, pushed, not merged. Started from `7a01f0a` (`main` with Phase 1). Verified at `94fecda` from a clean clone; later commits change only documents.

## 1. Verdict: CONDITIONAL PASS

Tasks 3.1 to 3.6 and both fixes are done. **One acceptance criterion is missed:** grouping reaches 90.9% precision and 75.0% recall on the held-out pairs, not 95% and 80%. The owner accepted this on 2026-12-25. Every other criterion is met on one machine. Still needed:

| Condition | Next step |
|---|---|
| Separate review of this branch | The owner's reviewer. No review ran during the implementation, by the owner's decision |
| Grouping on real errors | The pairs are invented. Watch the first real issues for wrong groupings |
| Upgrade of a real installation | Read the [upgrade notes](../UPGRADE_NOTES.md), then run the backfill |
| CI on GitHub | Open a pull request |

## 2. Acceptance

| Criterion | Result | Command |
|---|---|---|
| At least 95% precision and 80% recall on held-out pairs | **Missed.** 75 pairs (40 same, 35 different): 30 grouped rightly, 3 grouped wrongly, 10 split. 30 of 33 is 90.9%, 30 of 40 is 75.0% | `npm test -w @sentinel/api -- fingerprintQuality` |
| 50 parallel first events make one issue with `event_count` 50 | **Met** | `npm test -w @sentinel/api -- issueIngest` |
| A resolved issue that happens again is regressed; an ignored one stays ignored | **Met** | same |
| N5: ingest p95 under 100 ms at 10 a second | **Met.** 70.1 ms in the final run, 22.0 ms in an earlier one; 600 errors each | `npm run test:ingest` |
| Contract tests for every new endpoint: roles, paging, bad input | **Met** | `npm test -w @sentinel/api -- issues.test access` |
| Browser: hostile text shows as text, status changes | **Met** | `E2E_ONLY=issues npm run test:stack` |
| Upgrading a Phase 1 database keeps all data; a 009 can follow 010 | **Met** | `npm test -w @sentinel/api -- migration010` |
| The Phase 1 API passes its tests on the new schema | **Met.** 367 of 367, no exceptions. Run before the final verification; the migration has not changed since | The API tests of `7a01f0a` with migration 010 added |
| Going back to Phase 1 and forward again | **Met**, with the real Phase 1 images on a throwaway server | `npm run test:rollback:issues` |
| A hostile stack of 32,000 characters | **Met** | `npm test -w @sentinel/api -- fingerprint.test issueIngest` |
| Earlier checks still pass | **Met**, see section 3 | |

### How the grouping was measured

The author of the grouping also wrote all 270 pairs. Three designs were tried. Each held-out set was committed before the design it measured and run once. **No label was changed.** After its run, a set joined the known pairs, so only its first run on a design is an honest estimate.

| Design | Commit | Right | Wrong groupings | Splits | Precision | Recall |
|---|---|---|---|---|---|---|
| 1: 5 frames | `8548f5a` | 29 | 5 | 11 | 85.3% | 72.5% |
| 2: message and 2 frames | `0e4ae0c` | 24 | 3 | 16 | 88.9% | 60.0% |
| 3: one placeholder, caller only for shared code (**used**) | `bb29764` | 30 | 3 | 10 | 90.9% | 75.0% |

With 75 pairs, one pair more or less moves these figures by 2 to 3 points. `fingerprintQuality.test.ts` guards the accepted level (90% and 75%), **not the original target**.

## 3. Results from the clean clone

| Command | Result |
|---|---|
| `npm ci`, `npm run build`, `npm run lint` | Exit 0 |
| `npm test` | 846 pass, 0 fail: API 500, platform 187, worker 86, collector 28, notifier 26, test safety 16, SDK 3. The suites were started in parallel, not with the single command |
| `npm audit` | 0 vulnerabilities |
| `npm run test:stack` | Pass, with 15 of 15 browser tests |
| `npm run test:deploy` | Pass: three bad versions, each followed by the previous one |
| `npm run test:backup` | Pass, restored in 20 s |
| `npm run test:rollback:issues`, `npm run test:rollback` | Pass: Phase 1 and Phase 0, back and forward |
| `npm run test:chaos` (seed 839981) | Pass: 102 kills, 0 of 2233 checks lost, 0 doubled, 0 dead letters. N1 p95 at most 1 s, N2 p95 1.0 s |

The verification was interrupted after `npm test` and continued on the same clone and commit. Stack, deploy and backup tests ran side by side, and so did the two rollback tests. Chaos and ingest ran alone, because they measure delays.

## 4. Tasks

| Task | Commit |
|---|---|
| Fix 1: errors dated in the future | `224d9d4` |
| Fix 2: Slack limit per notifier process, documented | `05d44b1` |
| 3.1 Labelled pairs | `a894e53`, `3cf42b5`, `55a6c73` |
| 3.2 Fingerprint | `8548f5a`, `0e4ae0c`, `bb29764`, `c1638cb` |
| 3.3 Migration 010, ingest, backfill | `5a6fe76` |
| 3.4 Issue endpoints | `9b52619` |
| 3.5 SDK fields | `9277429` |
| 3.6 Dashboard | `6835472` |
| Rollback rehearsal and N5 | `8a8b56e` |

## 5. Changes and deviations

- **Fingerprint design:** the type, the normalised message and one or two frames, instead of up to five frames. The owner approved the change after the first miss.
- **Database:** migration 010 only, with the approved SQL. Migrations 001 to 008 are unchanged and 009 is free.
- **Dependencies:** no new package.
- **`POST /v1/errors`:** the response gains only `issueId`. Long values are cut and marked, and a report may be 1 MB instead of 100 KB.
- **Added to the design:** the backfill command, `npm run test:rollback:issues` and `npm run test:ingest`.
- **Documents** that placed Phase 2 before Phase 3 are corrected.

## 6. Known problems

- **Some different bugs share an issue, and some bugs are split.** An issue can't be split or merged by hand in this phase. A changing name without quotes, as in "Dr. Weber is not available", makes an issue for each name.
- **Only V8 stack traces are read.** Other errors are grouped by type and message.
- **Resolving or ignoring an issue applies to everything grouped in it,** including a different bug that was grouped wrongly.
- **`event_count` counts all events ever,** while events older than 30 days are deleted. The event list can be shorter than the count.
- **A client's clock may be up to 5 minutes fast** before the server's time is used. Future dates stored before this version stay until retention reaches them.
- **While migration 010 builds its index,** new errors can't be stored.
- The known problems of [Phase 1](PHASE_1_COMPLETION_REPORT.md) are unchanged.

## 7. Not verified

- Grouping of real production errors.
- Issue lists for a service with many thousands of issues, and migration 010 or the backfill on a large table.
- N5 on a real server, or with more than 10 errors a second.
- CI, image publishing and the deploy workflow on GitHub for this branch.
- Real Slack, a real server, 24 hours of running, and browsers other than Chromium.
- The 10-minute outage test (`npm run test:notification-outage`) was not repeated: it wasn't requested and the notifier's code hasn't changed.
