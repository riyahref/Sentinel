# Phase 3 progress

Read this first when resuming. Branch `feat/phase-3-error-issues`, started from `7a01f0a` (`main` with Phase 1). Phase 2 is postponed: no rollups, SLOs or tracing. Migration 010 keeps its number and 009 stays free. Going back from Phase 3 means Phase 1. Fingerprints are deterministic and versioned, without AI. No new runtime package.

| Task | Status | Test command | Result | Open points |
|---|---|---|---|---|
| Fix 1: `occurredAt` in the future | Done | `npm test -w @sentinel/api -- errors.test`; `npm test -w @sentinel/worker -- maintenance` | Both failed first. More than 5 minutes ahead becomes the server's time; stored rows further ahead are ignored by error rules | A fast clock of up to 5 minutes still counts at once. Old rows with a future date stay until retention reaches that date |
| Fix 2: 20 Slack messages a minute per notifier process | Done | `npm run test:support -- documentation` | Behaviour unchanged, now stated in the upgrade notes and the design. The test checks the documents, because there is no behaviour to fail | |
| 3.1 Labelled pairs | Done, before 3.2 | `npm test -w @sentinel/api -- errorPairs` | 353 pairs. Tuning: 25 same, 20 different. Three held-out sets of 40 same and 35 different, and a fourth of 42 and 41. Each was committed before the design it measured and run once | Invented by the author of the grouping, not collected from production |
| 3.2 Fingerprint | **Done, target missed.** The owner accepted design 3 on 2026-12-25 | `npm test -w @sentinel/api -- fingerprint` | See the table below. `fingerprintQuality.test.ts` guards what was measured: 90% and 75% on the third set, 91% and 80% on the fourth | Precision 91.9% instead of 95% on the newest set, so the verdict is CONDITIONAL PASS at best |
| 3.3 Migration 010, ingest, backfill | Done | `npm test -w @sentinel/api -- issueIngest migration010` | 50 parallel first events: one issue, `event_count` 50. A later 009 still runs after 010 | The Phase 1 API passes all 367 of its tests on the new schema |
| 3.4 Issue endpoints, priority, regression | Done | `npm test -w @sentinel/api -- issues.test access` | Roles, paging, bad input, audit and priority | None |
| 3.5 SDK fields | Done | `npm test -w @sentinel/sdk` and `npm test -w @sentinel/api -- issueIngest` | The SDK against the real API; the body of older SDKs still works | None |
| 3.6 Dashboard issue pages | Done | `E2E_ONLY=issues npm run test:stack` | Hostile text shows as text, status changes, viewer can only read | None |
| Rollback and N5 | Done | `npm run test:rollback:issues`, `npm run test:rollback`, `npm run test:ingest` | Phase 1 and back, Phase 0 and back. Ingest p95 22 ms | None |
| Final verification from a clean clone and report | Done | See [the report](PHASE_3_COMPLETION_REPORT.md) | CONDITIONAL PASS. All checks pass at `94fecda`; only the grouping target is missed | See the next line |
| Fixes after the independent review of `5e41115` | Done | `npm test -w @sentinel/api -- fingerprint errorPairs` | Names stay in fixed messages, fourth held-out set, growth of `issues` documented. Lint, tests, audit, stack and Phase 1 rollback pass at `0a4d571` | Review of the fixes |

**Fingerprint measurements.** Target: 95% precision, 80% recall. No label was changed. After its run, each held-out set joined the known pairs.

| Design | Commit | Known pairs | Held-out set | Right | Wrong groupings | Splits | Precision | Recall |
|---|---|---|---|---|---|---|---|---|
| 1: 5 frames, message only without frames | `8548f5a` | 45: 95.8% / 92.0% | first, 75 pairs | 29 | 5 | 11 | 85.3% | 72.5% |
| 2: message and 2 frames (approved change) | `0e4ae0c` | 120: 98.2% / 84.6% | second, 75 pairs | 24 | 3 | 16 | 88.9% | 60.0% |
| 3: one placeholder, caller only for shared code | `bb29764` | 195: 97.8% / 84.8% | third, 75 pairs | 30 | 3 | 10 | 90.9% | 75.0% |
| 3 with names kept in fixed messages (after the review) | `72336d8` | 195: 97.8% / 82.9% | fourth, 83 pairs | 34 | 3 | 8 | 91.9% | 81.0% |
