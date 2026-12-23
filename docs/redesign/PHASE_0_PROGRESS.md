# Phase 0 progress

Read this first when resuming. Approved documents: commit `bbd0ca0`. Gate A answers override the documents.

| Task | Status | Commit | Test command | Result | Open points |
|---|---|---|---|---|---|
| 0.0 Manual deploy | Done | `a96a4e9` | Read the triggers in `deploy.yml` | `workflow_dispatch` is the only trigger | Takes effect once merged to `main`. Real confirmation needs a push |
| 0.1 Test setup | Done | `3bbbff4` | `npm run test:infra:up && npm test` | Guard and workflow 14, API 28, worker 16, notifier 3, collector 1, SDK 1: all pass | E5, E10 and E11 use `test.failing`. Each was run once as a normal test and failed for the documented reason: E5 returned 100, E10 had duplicates in 19 of 20 rounds, E11 never delivered |
| 0.2 Migration runner | Done | `d8a04e6` | `npx jest src/db` in `packages/api` | 14 pass after the review fixes; 11 of the first 12 failed on the old runner | A file marked `-- sentinel:no-transaction` must hold one repeatable statement. API startup still runs migrations everywhere until 0.16 adds the production step |
| 0.3 Migration 007 | Done | `f2998d7` | `npx jest` in `packages/api` and `packages/worker` | API 49 and worker 18 pass after the review fixes. E10: 20 rounds, 40 incidents and 40 notifications each, 0 duplicates. The original API at `db6ba4f` passes its 27 tests on the new schema | SQL is identical to the approved document. The first account is created as `admin` here, because the new column defaults to `viewer`. If the original API is rolled back onto an empty database, its first account is a `viewer`; the reset script in 0.8 must be able to restore an admin |

## Batch 1 database review

No critical or high findings. Fixed in `fix: close gaps found by the batch 1 database review (0.1-0.3)`, each with a check that failed first or was reproduced:

- A failed concurrent index build was later recorded as applied with an invalid index.
- Losing the connection while waiting for the migration lock ended the process.
- The E10 test also passed without the conflict-safe insert. `alertService.test.ts` now proves it.
- `PGOPTIONS` could set the disposable marker from the client side.

Open, to handle in later tasks:

| Item | Where |
|---|---|
| Out-of-range intervals and timeouts return 500 since migration 007, until the API validates them. Don't release 0.3 without 0.5. The original API keeps returning 500 for them after a rollback | 0.5, upgrade notes |
| The reset script must be able to make an account an admin | 0.8 |
| Two API starts on an empty database race to create the first account, and one exits | 0.8 |
| Deleting a service while a migration holds locks on `incidents` and `services` can deadlock. Later migrations should lock `services` first | 0.13 |
| A long read, such as a backup, makes migration 007 fail after 5s. Let the backup finish first. Migrations need a direct connection, not a transaction-pooling proxy | 0.16, 0.19, upgrade notes |
| Not in Phase 0 scope: several workers can each send "resolved" for one incident, because `resolveIncident` doesn't check that it is still open. Existed before | Owner to decide; otherwise Phase 1 |
