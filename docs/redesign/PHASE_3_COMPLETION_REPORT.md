# Phase 3 completion report: "Error issues"

Date: 2026-12-25. Branch: `feat/phase-3-error-issues`, pushed, not merged. Started from `7a01f0a` (`main` with Phase 1). First verified at `94fecda`. After the independent review of `5e41115`, the fixes were verified at `0a4d571`, also in a clean clone; later commits change only documents.

## 1. Verdict: CONDITIONAL PASS

Tasks 3.1 to 3.6 and both fixes are done. **One acceptance criterion is missed:** the precision of the grouping. On the newest held-out set it is 91.9%, not 95%; recall is 81.0% and meets its 80%. Before the review the owner had accepted 90.9% and 75.0%, on 2026-12-25. Every other criterion is met on one machine. Still needed:

| Condition | Next step |
|---|---|
| Review of the fixes | The independent review of `5e41115` found one problem to fix, see section 2. The commits since then are not reviewed |
| Grouping on real errors | The pairs are invented. Watch the first real issues for wrong groupings |
| Upgrade of a real installation | Read the [upgrade notes](../UPGRADE_NOTES.md), then run the backfill |
| CI on GitHub | Open a pull request |

## 2. Acceptance

| Criterion | Result | Command |
|---|---|---|
| At least 95% precision and 80% recall on held-out pairs | **Precision missed, recall met.** Fourth set, 83 pairs (42 same, 41 different): 34 grouped rightly, 3 grouped wrongly, 8 split, 38 kept apart rightly. 34 of 37 is 91.9%, 34 of 42 is 81.0% | `npm test -w @sentinel/api -- fingerprintQuality` |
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

### Finding of the independent review

`normalizeMessage` erased every quoted name, so different bugs shared an issue: `(reading 'street')` and `(reading 'country')` in one function, two missing relations, two missing columns, and two missing modules. The held-out sets until then hardly had such pairs, so their 90.9% was too favourable for these common errors.

**Fixed in `72336d8`,** with 12 tests that failed first. The name now stays in `(reading '…')`, `(setting '…')`, `Cannot read property '…' of`, `Cannot set property '…' of`, `relation "…"`, `column "…"`, `Cannot find module '…'` and `Cannot find package '…'`. A name with a digit and the absolute path of a module are still replaced. The hostile texts of 32,000 characters now cover the new patterns too.

**`FINGERPRINT_VERSION` stays 1,** because this version was never released. A test installation that ran an earlier commit of this branch gets new issues for the errors concerned.

| Set | Before the fix: right / wrong groupings / splits | Precision, recall | After | Precision, recall |
|---|---|---|---|---|
| Tuning, 45 pairs | 22 / 0 / 3 | 100%, 88.0% | 21 / 0 / 4 | 100%, 84.0% |
| First held-out, 75 | 34 / 1 / 6 | 97.1%, 85.0% | 34 / 1 / 6 | 97.1%, 85.0% |
| Second held-out, 75 | 33 / 1 / 7 | 97.1%, 82.5% | 32 / 1 / 8 | 97.0%, 80.0% |
| Third held-out, 75 | 30 / 3 / 10 | 90.9%, 75.0% | 30 / 3 / 10 | 90.9%, 75.0% |
| **Fourth held-out, 83** | 37 / 13 / 5 | 74.0%, 88.1% | **34 / 3 / 8** | **91.9%, 81.0%** |

- The fourth set was committed in `698f5a5`, before the change, and run once on the new rules. Neither rules nor labels were changed after that. The run on the old rules came afterwards, only to compare.
- Its author knew which change was planned, and wrote pairs for and against it. Read the gain from 74.0% with that in mind.
- Wrongly grouped in it: two lengths in `character varying(…)`, two properties in `Cannot destructure property '…'`, and two words in `syntax error at or near "…"`.
- **The price is more splits.** Two older pairs and three of the fourth set are split only since the fix: names chosen at run time, such as a language, a sport or the schema of a tenant.
- The older sets still meet the levels in `fingerprintQuality.test.ts`. None was lowered; the fourth set was added with 91% and 80%.

### How the grouping was measured

The author of the grouping also wrote all 353 pairs. Three designs were tried before the review. Each held-out set was committed before the design it measured and run once. **No label was changed.** After its run, a set joined the known pairs, so only its first run on a design is an honest estimate.

| Design | Commit | Right | Wrong groupings | Splits | Precision | Recall |
|---|---|---|---|---|---|---|
| 1: 5 frames | `8548f5a` | 29 | 5 | 11 | 85.3% | 72.5% |
| 2: message and 2 frames | `0e4ae0c` | 24 | 3 | 16 | 88.9% | 60.0% |
| 3: one placeholder, caller only for shared code (**used**) | `bb29764` | 30 | 3 | 10 | 90.9% | 75.0% |

With 75 or 83 pairs, one pair more or less moves these figures by 2 to 3 points. `fingerprintQuality.test.ts` guards the measured levels, **not the original target**.

## 3. Results from the clean clone

After the review, at `0a4d571`:

| Command | Result |
|---|---|
| `npm ci`, `npm run build`, `npm run lint` | Exit 0 |
| `npm test` | 883 pass, 0 fail: API 537, platform 187, worker 86, collector 28, notifier 26, test safety 16, SDK 3. The suites were started in parallel, not with the single command |
| `npm audit` | 0 vulnerabilities |
| `npm run test:stack` | Pass, with 15 of 15 browser tests. The images were built just before, so it ran with `--skip-build` |
| `npm run test:rollback:issues` | Pass, side by side with the stack test |

Before the review, at `94fecda`. **The deploy, backup, Phase 0 rollback, chaos and ingest tests were not repeated after the fix,** which changes only how a message is normalised:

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
| 3.1 Labelled pairs | `a894e53`, `3cf42b5`, `55a6c73`, `698f5a5` |
| 3.2 Fingerprint | `8548f5a`, `0e4ae0c`, `bb29764`, `c1638cb`, `72336d8`, `0a4d571` |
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

- **Some different bugs share an issue, and some bugs are split.** An issue can't be split or merged by hand in this phase. A changing name without quotes, as in "Dr. Weber is not available", makes an issue for each name. So does a property, table or module chosen at run time.
- **Issues are never deleted,** also when their events are. Messages with changing names that aren't in quotes can therefore make the table grow without limit. Retention for issues is not built or designed yet.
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
