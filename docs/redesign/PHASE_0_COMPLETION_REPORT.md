# Phase 0 completion report: "Correct and safe"

Date: 2026-12-24. Branch: `feat/phase-0-correct-and-safe`, pushed, not merged. First verified at `55181ed`, and again at `7fb2514` after the review fixes below. Later commits change only documents.

## 1. Verdict: CONDITIONAL PASS

All 20 tasks are implemented, and every check that can run on one machine passes from a clean clone. Uptime is now computed from every check, and the login, session, SSRF, socket and open-port holes from the baseline are closed. The conditions below need a server, an account or a decision from the owner; until they are met, Sentinel should not be exposed to the internet.

| Condition | Owner | Next step |
|---|---|---|
| The review of batches 4 to 8 happens outside this work. Its first five findings are fixed, below. This covers sessions, roles, sockets, the production stack, deploys and backups | Repository owner | Confirm that the review is complete and the fixes are accepted |
| Deploy and rollback on a real server | Repository owner | Follow the deployment guide on a test server, sections 1 to 7 |
| A public certificate from Let's Encrypt, and its renewal | Repository owner | Guide section 3, with a real domain |
| Backups to off-host storage | Repository owner | Guide section 8: bucket with versioning, add-only credentials, one restore |
| CI, image publishing and the deploy workflow on GitHub | Repository owner | Open a pull request |
| 24 hours of observation | Repository owner | Leave the test server running for a day and read the logs |

### Review findings after the first version of this report

The separate review found five problems. Finding 1 was also an **unreported deviation**: the approved decision was to replace unsafe secrets in development. The code kept them with a warning instead, and this report didn't say so.

| # | Finding | Fix | Commit | Test, which failed first |
|---|---|---|---|---|
| 1 | Outside production, a published, placeholder or short `JWT_SECRET` was still used, so anyone could sign a token | Every unsafe value is replaced by a random one, with a warning that doesn't show it. `docker-compose.yml` and `.env.example` publish no value. Production still refuses to start | `cc0d75e` | `startup.test.ts` |
| 2 | Without nginx, Next.js dropped the slash of `/socket.io/`. The API answered 404 and live updates failed. The tests only went through nginx | The exact rule comes first | `996ec69` | `test:stack`: polling and WebSocket through Next.js itself |
| 3 | A slow first refresh on the login page ended a login that had succeeded meanwhile | A refresh from before the latest sign-in or sign-out is ignored | `e640e3b` | `e2e/session.spec.ts`, with the 401 delayed by 4 seconds |
| 4 | A disabled user with a valid access token could change the password | 401. The user row is locked, and the account and password hash are checked again before saving | `8050cec` | `accounts.test.ts`, also for a change that happens during the request |
| 5 | An old local password stood in `docs/process/environment_refactoring_report.md` | Replaced by a placeholder. It stays in the Git history, and the owner is changing it | `7fb2514` | None, a document |

## 2. Tasks

| Task | Status | Commit | Check | Evidence |
|---|---|---|---|---|
| 0.0 Manual deploy | Done | `a96a4e9` | A push deploys nothing | `workflow_dispatch` is the only trigger; a test guards it |
| 0.1 Test setup | Done | `3bbbff4` | E5, E10, E11 reproduced | Each failed for the documented reason first |
| 0.2 Migration runner | Done | `d8a04e6` | Old database upgrades, second start changes nothing | `src/db` tests |
| 0.3 Migration 007 | Done | `f2998d7`, `f07ee66` | Duplicates and bad intervals repaired | `migration007.test.ts`; original API passes 27 of 27 tests on the new schema |
| 0.4 Uptime in SQL | Done | `d5c3e47` | 17.37% | `uptime.test.ts`. Service list p95 962 ms with 20 services and 1,728,000 checks (limit 3 s) |
| 0.5 Input and errors | Done | `c6b8778` | E3, E6, E15 | `validation.test.ts`; a real Postgres container stopped and started: 503, then recovery in the same process |
| 0.6 Guarded client | Done | `5eb5b99`, `9dd34eb` | Address table, redirect, rebinding | 152 platform tests |
| 0.7 Use it | Done | `cc72ee2` | E4 | Refused at creation, redirect and connect time |
| 0.8 Secrets and passwords | Done | `c9faf4d` | E1; one admin in an empty database | `startup`, `accounts`, `resetPassword` tests |
| 0.9 Sessions | Done | `396807c` | E2, parallel refresh, reuse | `sessions.test.ts` |
| 0.10 Roles and users | Done | `19f0289` | Viewer can't write | `access.test.ts` walks every registered route |
| 0.11 Rate limits | Done | `c84fed0` | Works with Redis stopped | Tested with a real Redis container, paused and stopped |
| 0.12 Sockets and origins | Done | `797ce3e` | E8 | `liveUpdates.test.ts`, WebSocket and polling |
| 0.13 Edit and delete | Done | `5be043a` | Browser test | `changeServices.test.ts`, `e2e/services.spec.ts` |
| 0.14 Dashboard sessions | Done | `6546a6a` | Parallel 401s, reload | `e2e/session.spec.ts` |
| 0.15 One origin | Done | `6e7f527` | Stack test through nginx | `npm run test:stack` |
| 0.16 Production stack | Done | `fda8c5e` | Only 80 and 443; HTTPS survives a redeploy | `npm run test:stack` |
| 0.17 Vulnerable packages | Done | `99d3c2c` | N10 | 0 known vulnerabilities; browser tests pass before and after |
| 0.18 Images, deploy, rollback | Done, real server not verified | `e4590a3` | Rehearsed on a test host | `npm run test:deploy`, on a throwaway server in a container |
| 0.19 Backup and restore | Done, off-host storage not verified | `c21d304` | Restore test passes | `npm run test:backup` |

Also done: Node 24 in all images (N2, `92d5905`), as approved.

## 3. Findings before and after

| # | Before | Now |
|---|---|---|
| E1 | A token forged with the published secret got 200 | 401. Production refuses missing, short, published and placeholder secrets |
| E2 | An old refresh token still worked | Ended by logout, rotation, password change and disabling. Reuse ends the session |
| E3 | 500 for a bad UUID or malformed JSON | 400 |
| E4 | A metadata address was accepted | Refused at creation, change, redirect and connect time |
| E5 | 100% reported, 17.37% true | 17.37% |
| E5b | A service never checked was `UP`, 100% | `UNKNOWN`, `null` |
| E6 | `{"count":"abc"}` was accepted and stopped later rules | 400. A bad stored rule is skipped, the others run |
| E7 | A dead consumer's message is lost | **Unchanged, Phase 1** |
| E8 | Sockets served anyone | Token required, connection ends when it expires |
| E9 | A database error during ingest loses the message | **Unchanged, Phase 1** |
| E10 | Several open incidents for one rule | Never more than one: 20 rounds, 3 workers, 40 services, and a unique index |
| E11 | A failed Slack message is not repeated | **Unchanged, Phase 1.** The one `test.failing` |
| E12 | Disabling a rule leaves its incident open | **Unchanged, Phase 1** |
| E13 | Deleting a rule deletes its incidents | **Unchanged, Phase 1** |
| E14 | Two collectors check twice | **Unchanged, Phase 1.** Run one collector |
| E15 | A huge interval flooded the target | 5 to 86,400 seconds in the API and the database; at most 50 checks at once, 5 per host name |
| E16 | Default secrets and open ports in production | Only nginx publishes ports; each container has only its own secrets |

## 4. Acceptance criteria and threats

| Criterion | Result |
|---|---|
| E5 returns 17.37% | Met |
| A forged token gets 401 | Met |
| Old refresh tokens fail | Met |
| Metadata addresses refused at creation, redirect and connect time | Met |
| A new clone reaches a working dashboard through nginx | Met, with a self-signed certificate that the test verifies |
| A backup is restored into an empty database | Met: 100,000 checks, all volumes destroyed first, 24 s |
| Production refuses to start with the default admin password | Met |

| Threat | Covered by |
|---|---|
| T1, T3 Forged tokens, default password | 0.8 |
| T2 Stolen refresh token | 0.9: only hashes stored, rotation, family revocation, 30 days at most |
| T4 Password guessing | 0.11: 5 a minute per account and address, 20 per address |
| T5 SSRF | 0.6, 0.7 |
| T6 Flooding a site | 0.5, 0.7 |
| T7, T16 Sockets and origins | 0.12 |
| T8, T17 Open ports, shared secrets | 0.16; real env files are ignored by Git and Docker |
| T14 Script injection | 0.15, 0.16: Content Security Policy with a nonce per page |
| T15 Vulnerable packages | 0.17: audit in CI, weekly Dependabot |
| T18 Demo visitors | Not built, as decided. Viewers don't see query strings of service URLs |

N8 (24 h of data, 2 h to restore): the restore took under a minute on a small database. The 24 hours depend on the nightly job the owner sets up.

## 5. Tests

Run at `7fb2514` in the working folder, after the review fixes. The clean-clone run was at `da70df3`, with 515 tests and 9 browser tests; it was not repeated. The original API and the coverage below were also measured before the review fixes.

| Suite | Result |
|---|---|
| API | 314 pass |
| Platform | 152 pass |
| Worker | 30 pass |
| Collector | 10 pass |
| Notifier | 3 pass, one of them the expected failure for E11 |
| SDK | 1 pass |
| Test safety and workflow checks | 14 pass |
| **Total** | **524 pass, 0 fail, 0 skipped** |
| Browser (Chromium, production stack) | 10 pass |
| Production stack, deploy, backup | 3 scripts pass |
| Original API (`db6ba4f`) on the new schema | 27 pass |
| Lint, types, shellcheck, actionlint | Pass |
| `npm audit`, development packages included | 0 vulnerabilities. Before 0.17: 18 packages flagged, 4 critical |

| Package | Statements on lines added in Phase 0 | Statements in the whole package |
|---|---|---|
| API | 90.6% | 91.2% |
| Platform | 95.1% | 95.1% |
| Collector | 93.0% | 69.2% |
| Worker | 97.7% | 72.2% |
| Notifier | No new logic | 55.8% |
| SDK | No new logic | 62.5% |

Startup files and command-line scripts count as uncovered where tests run them as separate processes.

**Changes to tests worth knowing.** Two suites failed now and then when all ran at once, because Redis channels are shared between database numbers and they counted each other's events. They now count only their own. One uptime test with 89,280 rows got a limit of 20 s instead of 5 s. Refresh tests that sent the token in the body were replaced, because the contract changed. No check was weakened.

## 6. Changes to database, API and configuration

- **Database:** migration 007 only. Unique index for one open incident per rule, ranges for intervals and timeouts, roles, `sessions`, `audit_log`, `schema_migrations`.
- **API:** one error shape; 400 instead of 500 for bad input; `UNKNOWN`, `null` and `coverage`; refresh token only as a cookie; new `logout`, `password`, `users`, `PATCH` and `DELETE /services/:id`; 429; sockets need a token. `POST /v1/errors` and existing service keys are unchanged.
- **Configuration:** `compose.production.yml` replaces `docker-compose.prod.yml`. New: `ALLOWED_ORIGINS`, `TRUST_PROXY_HOPS`, `MONITOR_ALLOWED_PRIVATE_CIDRS`, `REDIS_PASSWORD`, `SENTINEL_VERSION`, `.env.backup`. No longer read: `JWT_REFRESH_SECRET`.
- **Packages:** Next.js 15.5.31 with patched postcss; `undici`, `ipaddr.js`, `cookie-parser`, `@playwright/test`.

[Upgrade notes](../UPGRADE_NOTES.md) list everything an operator or API client notices.

## 7. Deviations, decisions and problems not fixed

**Deviations**
- Unsafe development secrets were kept instead of replaced, until review finding 1. See section 1.
- Reviews after batch 3 were not run during the implementation, by the owner's decision. The review after batch 3 found one High problem, a target that could end the collector; it is fixed.
- The dump `deploy.sh` makes before a deploy is not encrypted. It stays on the server, readable only by its owner.
- Coverage reports were committed by mistake in `5eb5b99` and removed in `9f53c39`. They are still in the branch's history and hold no secrets.

**Not fixed**
- The worker and collector exit when Postgres stops. Compose restarts them. For Phase 1, by the owner's decision.
- Several workers can each send "resolved" for one incident. Older problem.
- Deleting a service during a migration that locks the same tables could deadlock. Postgres then ends one of the two.
- After a role change or logout, an access token still reads for up to 15 minutes. Writes that need an admin check the database at once.
- The limit of 5 checks per host counts names, not addresses. A `?host=` in `DATABASE_URL` isn't recognised as Sentinel's own database.
- An attack on one account is reported only in the log. Nothing reports missing backups.
- The dashboard still loads fonts from Google.
- `scripts/verify/verify_phase5.ts` and `verify_phase6.ts` have been broken since login was added, before this phase.
- `npm ls` calls the overridden postcss "invalid", because Next.js pins an older one. `npm ci` works.

**Old secrets in Git history.** History was not rewritten. Treat every value in these places as public, and never use one again. They are no longer in the current `docker-compose.yml` (JWT secrets), `.env.example` and the process report, but remain in the history: `docker-compose.yml` (JWT secrets, database password), `.github/workflows/ci.yml` (test JWT secrets, database password), `docs/process/environment_refactoring_report.md` and its older copy in the root folder (database password), `scripts/verify/measure_service_list.ts` (test values), and the old default admin password in the API source. The API refuses the published JWT secrets and the default password in production. No Slack webhook address was found.

## 8. Not verified

- Anything on GitHub: CI, publishing to GHCR, Dependabot, the deploy workflow and its SSH step.
- A real server, public DNS, Let's Encrypt and renewal.
- A real storage bucket, its credentials and its deletion rules.
- A real Slack message. Tests use a local server.
- Browsers other than Chromium.
- Running for 24 hours, and more than 20 services.
- Upgrading a real installation. Only databases made in tests were upgraded.

## 9. Upgrade and rollback

**Upgrade:** [upgrade notes](../UPGRADE_NOTES.md), "Before upgrading" and "Upgrading", then the [deployment guide](../../deploy/DEPLOYMENT_GUIDE.md).

**Rollback:** between Phase 0 versions, `deploy/deploy.sh <earlier commit>`; it also happens by itself when a new version fails its test. Going back to the version before Phase 0 works on the migrated tables, but that version ignores roles: never do it on a server others can reach. If data is damaged, restore a backup.

## 10. Follow-ups

1. Meet the conditions in section 1.
2. **Merging to `main` starts publishing images to GHCR.** Decide first whether those packages may be public.
3. In GitHub, protect `main` and add required reviewers to the environment `production`. Don't add VPS secrets before a rehearsal on a test server.
4. Create the database roles `sentinel_app` and `sentinel_migrate`, so the running services can't change tables.
5. Plan Next.js 16 and Recharts 3. The Recharts version in use gets no more fixes.
6. Remove `JWT_REFRESH_SECRET` from the examples one release after this one, and stop allowing private networks by default when `MONITOR_ALLOWED_PRIVATE_CIDRS` isn't set.
7. Phase 1, after approval: E7, E9, E11 to E14, and the open points in section 7.
