# Phase 0 progress

Read this first when resuming. Approved documents: commit `bbd0ca0`. Gate A answers override the documents.

| Task | Status | Commit | Test command | Result | Open points |
|---|---|---|---|---|---|
| 0.0 Manual deploy | Done | `a96a4e9` | Read the triggers in `deploy.yml` | `workflow_dispatch` is the only trigger | Takes effect once merged to `main`. Real confirmation needs a push |
| 0.1 Test setup | Done | `3bbbff4` | `npm run test:infra:up && npm test` | Guard and workflow 14, API 28, worker 16, notifier 3, collector 1, SDK 1: all pass | E5, E10 and E11 use `test.failing`. Each was run once as a normal test and failed for the documented reason: E5 returned 100, E10 had duplicates in 19 of 20 rounds, E11 never delivered |
| 0.2 Migration runner | Done | `d8a04e6` | `npx jest src/db` in `packages/api` | 14 pass after the review fixes; 11 of the first 12 failed on the old runner | A file marked `-- sentinel:no-transaction` must hold one repeatable statement. API startup still runs migrations everywhere until 0.16 adds the production step |
| 0.3 Migration 007 | Done | `f2998d7` | `npx jest` in `packages/api` and `packages/worker` | API 49 and worker 18 pass after the review fixes. E10: 20 rounds, 40 incidents and 40 notifications each, 0 duplicates. The original API at `db6ba4f` passes its 27 tests on the new schema | SQL is identical to the approved document. The first account is created as `admin` here, because the new column defaults to `viewer`. If the original API is rolled back onto an empty database, its first account is a `viewer`; the reset script in 0.8 must be able to restore an admin |
| 0.4 Uptime in SQL | Done | `d5c3e47` | `npx jest uptime metricsCalculator` in `packages/api`; `scripts/verify/measure_service_list.ts` | 37 pass, 11 failed first. E5 returns 17.37. Service list with 20 services and 1,728,000 checks: p50 796 ms, **p95 962 ms**, max 1,114 ms over 60 requests on Postgres 16 with default settings (owner's limit: 3 s) | One query, no new index, cache or rollup. The old in-memory percentile function and its tests moved to SQL and `uptime.test.ts` |
| 0.5 Input and errors | Done | `c6b8778` | `npx jest validation databaseOutage checkAlertRules` in `packages/api`; `npx jest alertService` in `packages/worker` | 57 of 66 validation tests and 7 of 13 worker tests failed first, all pass now. The outage test runs the real API process against its own Postgres container: before, the process exited; now it returns 503 `UNAVAILABLE` and recovers with the same process | Out-of-range values return 400, which closes the batch 1 warning about releasing 0.3 without 0.5 |
| N2 Node 24 | Done | `92d5905` | `docker build` for all five images; full test suite | All images build and run v24; 192 tests pass | Approved scope addition. `sentinel-sdk` declares no Node requirement, and none was added. `TEST_SHARD` lets parts of one suite run in parallel on separate data |
| 0.6 Guarded client | Done | `5eb5b99` | `npm test -w packages/platform` | 136 pass, 95% statements. Covers IPv4, IPv6, mapped, NAT64, 6to4, decimal, octal and hex forms, redirects, rebinding, and Sentinel's own Postgres and Redis | Also blocks the Azure (`168.63.129.16`) and Google IPv6 (`fd20:ce::254`) metadata addresses, and every IPv6 range not handed out for global use. Real certificate errors were confirmed by hand against `expired.badssl.com` |
| 0.7 Use it | Done | `cc72ee2` | `npx jest blockedTargets` in `packages/api`; `npm test -w packages/collector` | 23 pass; 16 of 19 failed first. Metadata addresses are refused at creation (400 `TARGET_NOT_ALLOWED`), on redirect and at connect time | The collector now skips a check while the previous one for that service is open. The notifier still uses plain `fetch` for the Slack URL, which only the operator can set |
| 0.8 Startup checks and passwords | Done | `c9faf4d` | `npx jest startup accounts resetPassword` in `packages/api` | E1: production exits on missing, short, published and placeholder secrets; forged tokens get 401. An empty database gets one admin, also with 5 parallel starts | Published secrets are stored as SHA-256 only. The published default password has to stand in the code, because bcrypt can only compare the plain value. Session handling follows in 0.9 |
| 0.10 Roles and users | Done | `19f0289` | `npx jest access users` in `packages/api` | A walk over every registered route proves its rule; a new route fails until it is listed. 10 rounds of two admins removing each other always leave one | A demoted admin still sees URL query strings until the token expires (15 minutes at most); writes are refused at once. Error events keep the route text the SDK sent, for every role |
| 0.11 Rate limits | Done | `c84fed0` | `npx jest rateLimit` in `packages/api` | The same rules hold with Redis and in memory. With a real Redis container paused and stopped, 5 requests take under 1.5 s, stay limited, and Redis is used again after it returns. Forged `X-Forwarded-For` is ignored | The alert for an attack on one account is an error log entry (`login_attack`), because Phase 0 has no other channel for operators |
| 0.15 Same-origin dashboard | Done | `6e7f527` | `npm run test:stack` (added with 0.16) | The dashboard calls `/v1` and `/socket.io` on its own origin; nginx uses port 3001 | Next.js forwards both paths when there is no nginx, so development works the same way |
| 0.16 Production stack | Done | `fda8c5e` | `npm run test:stack` | Through nginx with a verified self-signed certificate: redirect, CSP nonces, live updates, blocked private targets. Only 80 and 443 published, each secret only where needed, no root in our containers. HTTPS, accounts and data survive recreating and removing the stack | Not verified: Let's Encrypt, a public server |
| 0.9 Sessions | Done | `396807c` | `npx jest sessions` in `packages/api` | E2: a stolen token used after the grace period ends the session for both. 10 parallel refreshes rotate once. 10 rounds of reuse against rotation leave no usable token | Access tokens stay valid until they expire (15 minutes) after a session ends |
| 0.12 Sockets and CORS | Done | `797ce3e` | `npx jest liveUpdates` in `packages/api` | E8: over WebSocket and polling, clients without a valid token are refused and get no event. Sockets end when the token expires. Other origins are refused | A disabled account keeps an open socket until its token expires, 15 minutes at most |
| 0.14 Dashboard sessions | Done | `6546a6a` | `npm run test:stack`, which runs `e2e/session.spec.ts` | In Chromium through nginx: reload stays signed in, 4 parallel 401s cause one refresh, two tabs reload together, an outage signs nobody out, sockets return with a new token, no token in script-readable storage | The "Socket.io Connected" badge in the header is fixed text and says nothing about the connection, as before |
| 0.13 Edit and delete services | Done | `5be043a` | `npx jest changeServices` in `packages/api`; `e2e/services.spec.ts` in `npm run test:stack` | Limits apply to the merged values, also for parallel changes; an old 2-second service can be renamed. In the browser: edit with a refused value, delete only after typing the name, a viewer sees no buttons | Deleting a service with an open incident sends no "resolved" message |
| 0.17 Vulnerable packages | Done | `99d3c2c` | `npm audit --omit=dev --audit-level=high`, also in CI | N10: 0 known vulnerabilities, development packages included (before: 18 packages flagged, 4 of them critical). Next.js 14.2.35 → 15.5.31 with postcss 8.5.24, React 18 kept. All 9 browser tests pass before and after | `npm ls` calls the overridden postcss "invalid", because Next.js pins 8.4.31. `npm ci` accepts it. Next.js 16 and Recharts 3 are major upgrades for later |
| 0.18 Images, deploy, rollback | Done; real server and GitHub **not verified** | `e4590a3` | `npm run test:deploy` | On a throwaway Linux server in a container, with its own registry: first deploy, upgrade, and going back after a crashing API (28s), a worker that stores nothing (159s, now at most about 130s) and a failing migration (27s). Local changes, unknown versions and a second deploy at once are refused. actionlint and shellcheck pass | Not run: the workflows on GitHub, publishing to GHCR, SSH to a server. Merging to `main` starts publishing images |
| 0.19 Backup and restore | Done; off-host storage **not verified** | `c21d304` | `npm run test:backup` | On a throwaway server with throwaway keys and a folder as remote: 100,000 checks backed up while new ones arrive, all volumes destroyed, restored into an empty installation in 20s with equal row counts and no sessions. A wrong key, a cut file and wrong counts change nothing, and an unusable database is swapped back | Not run: a real bucket and its retention. No alert when backups stop: watch the newest file from outside |

**Finished.** Verified from a clean clone on 2026-12-24. Result, evidence and open conditions: [PHASE_0_COMPLETION_REPORT.md](PHASE_0_COMPLETION_REPORT.md).

**Reviews after batch 3.** On 2026-12-24 the owner asked to stop reviewing and work on the implementation only. The batch 4 security review was stopped before it reported, and the later reviews are not run.

**Security review after batch 3** (commit `cc72ee2`). No way to reach a blocked address was found. Fixed: a target could end the collector process (High), kept-open connections, hanging DNS names delaying other checks, missing metadata addresses, own services with an unspecified or unresolved address, a password in a startup error, one weak test. Not fixed: the limit of 5 per host counts names, so several names for one server count separately (needs an admin account; a limit per address belongs with the Phase 1 scheduler); a `?host=` parameter in `DATABASE_URL` isn't recognised as Sentinel's own Postgres; a late DNS answer can still open a connection to a vetted address after the timeout.

## Recorded for Phase 1

- The worker's and collector's `pg` pools have no `error` listener either (`packages/worker/src/config/db.ts`, `packages/collector/src/config/db.ts`), so both processes exit when Postgres stops. Compose restarts them. Not changed, by the owner's decision.
- Several workers can each send "resolved" for one incident, because `resolveIncident` doesn't check that it is still open.
- `scripts/verify/verify_phase5.ts` and `verify_phase6.ts` have not worked since login was added, because they send no token. Only their intervals were updated.

## Process since batch 2

The owner removed the review stop between batches on 2026-12-24 and decided in advance: the 0.4 limit is 3 s; Next.js 15.5.31 with a `postcss` override and React 18 for 0.17, plus compatible non-major updates; 0.5 makes the API survive a Postgres outage.

## Batch 1 database review

No critical or high findings. Fixed in `f07ee66`, each with a check that failed first or was reproduced:

- A failed concurrent index build was later recorded as applied with an invalid index.
- Losing the connection while waiting for the migration lock ended the process.
- The E10 test also passed without the conflict-safe insert. `alertService.test.ts` now proves it.
- `PGOPTIONS` could set the disposable marker from the client side.

Open, to handle in later tasks:

| Item | Where |
|---|---|
| Closed by 0.5: out-of-range intervals and timeouts returned 500 after migration 007. The original API keeps returning 500 for them after a rollback | 0.5, upgrade notes |
| The reset script must be able to make an account an admin | 0.8 |
| Two API starts on an empty database race to create the first account, and one exits | 0.8 |
| Deleting a service while a migration holds locks on `incidents` and `services` can deadlock. Later migrations should lock `services` first | 0.13 |
| A long read, such as a backup, makes migration 007 fail after 5s. Let the backup finish first. Migrations need a direct connection, not a transaction-pooling proxy | 0.16, 0.19, upgrade notes |
| Not in Phase 0 scope: several workers can each send "resolved" for one incident, because `resolveIncident` doesn't check that it is still open. Existed before | Owner to decide; otherwise Phase 1 |
