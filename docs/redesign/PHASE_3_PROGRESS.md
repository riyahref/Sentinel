# Phase 3 progress

Read this first when resuming. Branch `feat/phase-3-error-issues`, started from `7a01f0a` (`main` with Phase 1). Phase 2 is postponed: no rollups, SLOs or tracing. Migration 010 keeps its number and 009 stays free. Going back from Phase 3 means Phase 1. Fingerprints are deterministic and versioned, without AI. No new runtime package.

| Task | Status | Test command | Result | Open points |
|---|---|---|---|---|
| Fix 1: `occurredAt` in the future | Done | `npm test -w @sentinel/api -- errors.test`; `npm test -w @sentinel/worker -- maintenance` | Both failed first. More than 5 minutes ahead becomes the server's time; stored rows further ahead are ignored by error rules | A fast clock of up to 5 minutes still counts at once. Old rows with a future date stay until retention reaches that date |
| Fix 2: 20 Slack messages a minute per notifier process | Done | `npm run test:support -- documentation` | Behaviour unchanged, now stated in the upgrade notes and the design. The test checks the documents, because there is no behaviour to fail | |
| 3.1 Labelled pairs | Done, before 3.2 | `npm test -w @sentinel/api -- errorPairs` | 120 pairs: tuning 25 same and 20 different, held out 40 same and 35 different | Invented by the author of the grouping, not collected from production |
