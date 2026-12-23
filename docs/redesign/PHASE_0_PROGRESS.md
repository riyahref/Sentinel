# Phase 0 progress

Read this first when resuming. Approved documents: commit `bbd0ca0`. Gate A answers override the documents.

| Task | Status | Commit | Test command | Result | Open points |
|---|---|---|---|---|---|
| 0.0 Manual deploy | Done | `a96a4e9` | Read the triggers in `deploy.yml` | `workflow_dispatch` is the only trigger | Takes effect once merged to `main`. Real confirmation needs a push |
| 0.1 Test setup | Done | `3bbbff4` | `npm run test:infra:up && npm test` | Guard and workflow 14, API 28, worker 16, notifier 3, collector 1, SDK 1: all pass | E5, E10 and E11 use `test.failing`. Each was run once as a normal test and failed for the documented reason: E5 returned 100, E10 had duplicates in 19 of 20 rounds, E11 never delivered |
| 0.2 Migration runner | Done | `d8a04e6` | `npx jest src/db` in `packages/api` | 12 pass; 11 of them fail on the old runner | A file marked `-- sentinel:no-transaction` must hold one repeatable statement. API startup still runs migrations everywhere until 0.16 adds the production step |
| 0.3 Migration 007 | Done | `feat(db): add migration 007 and one open incident per rule (0.3)` | `npx jest` in `packages/api` and `packages/worker` | API 47 and worker 16 pass. E10: 20 rounds, 40 incidents and 40 notifications each, 0 duplicates. The original API at `db6ba4f` passes its 27 tests on the new schema | SQL is identical to the approved document. The first account is created as `admin` here, because the new column defaults to `viewer`. If the original API is rolled back onto an empty database, its first account is a `viewer`; the reset script in 0.8 must be able to restore an admin |
