# Phase 0 progress

Read this first when resuming. Approved documents: commit `bbd0ca0`. Gate A answers override the documents.

| Task | Status | Commit | Test command | Result | Open points |
|---|---|---|---|---|---|
| 0.0 Manual deploy | Done | `a96a4e9` | Read the triggers in `deploy.yml` | `workflow_dispatch` is the only trigger | Takes effect once merged to `main`. Real confirmation needs a push |
| 0.1 Test setup | Done | `test: run every package against disposable Postgres 16 and Redis 7 (0.1)` | `npm run test:infra:up && npm test` | Guard and workflow 14, API 28, worker 16, notifier 3, collector 1, SDK 1: all pass | E5, E10 and E11 use `test.failing`. Each was run once as a normal test and failed for the documented reason: E5 returned 100, E10 had duplicates in 19 of 20 rounds, E11 never delivered |
