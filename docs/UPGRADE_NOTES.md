# Upgrade notes

Read this before upgrading an existing installation. The newest phase comes first. From a version before Phase 0, read both parts and do the steps of Phase 0 first.

# Phase 2, "Scale"

Built after Phase 4. SLOs and tracing, which the plan also lists under Phase 2, don't exist.

## What you will notice

- **The 7-day and 30-day figures are much faster and just as exact.** They come from summaries that the worker writes with each check. The worker also summarises the stored checks after the upgrade. Until it has done a day, that day is read as before, so the figures are right from the first moment.
- **Percentiles over 7 and 30 days are new, and estimates.** The dashboard shows them with a `~`. Those of the last 24 hours stay exact.
- **`GET /v1/services/:id/metrics` is new.** Nothing else in the API changed.
- **Checks are still kept for 35 days.** Daily summaries are kept for 400.
- **A second API container is possible,** with `compose.scale.yml`. The default stays at one. See section 9 of the deployment guide.

## Upgrading

Follow section 7 of [the deployment guide](../deploy/DEPLOYMENT_GUIDE.md). Migration 009 only adds two tables. It is applied after 010 and 011, which is expected.

## Rolling back to Phase 4

Roll back as described in section 7 of the deployment guide. Nothing is lost. The older worker writes no summaries, and the gap is filled after you upgrade again. If the older version was busy with checks from earlier days, after an outage for example, also run this once. It is safe to repeat:

```bash
sentinel exec worker node packages/worker/dist/scripts/backfillRollups.js
```

# Phase 4, "Investigator"

## Before you upgrade

**Add `AI_DATABASE_PASSWORD` to `.env.production`,** also if you never use AI: `echo "AI_DATABASE_PASSWORD=$(openssl rand -hex 24)" >> .env.production`. Two restricted database roles get it. Without it the new version refuses to start, and the running one stays as it is.

## What you will notice

- **A new container, `ai-worker`,** with at most 256 MB. It answers `/readyz` and `/metrics` on port 9105, inside the Compose network only.
- **Each new incident gets an analysis** about a minute after it opens, from fixed rules. Older incidents get none.
- **AI is off,** for the whole installation and for each service. Nothing is sent to Groq until you set `AI_ENABLED=true` and `GROQ_API_KEY` **and** tick "AI investigations" for a service. Read [what is sent](redesign/AI_DATA_SHARING.md) first.
- **Slack gets one more message for an incident** when a model reported a cause with medium or high confidence. The first message never waits for it.
- **Service keys can have the scope `deploys:write`.** Existing keys and SDK versions work as before.

## Upgrading

Follow section 7 of [the deployment guide](../deploy/DEPLOYMENT_GUIDE.md). Migration 011 only adds tables, columns and policies.

## Rolling back to Phase 3

Roll back as described in section 7 of the deployment guide. The `ai-worker` container goes away, and all reports stay in the database. Incidents that open meanwhile get no analysis. A waiting Slack message about a finished analysis is marked as failed by the older notifier. To stop only the AI, set `AI_ENABLED=false` and run `sentinel up -d --no-build --wait`.

# Phase 3, "Error issues"

Phase 3 follows Phase 1 directly. Phase 2 comes later.

## What you will notice

- **An error dated more than 5 minutes in the future gets the server's time.** The answer is still 201, and its `occurred_at` shows the stored time. Before, such an error kept its incident open until that date. Rows that are stored already stay, but alert rules ignore them.
- **Errors are grouped into issues.** The same bug on another line, with another number or in another build stays one issue. The grouping follows fixed rules and is not perfect: a changing name without quotes in the message makes an issue for each name. Issues are never deleted, so such messages can make the table grow without limit.
- **The SDK sends the type of an error, and the release if you set one:** the `release` option or `SENTINEL_RELEASE`. Older versions of the SDK keep working.
- **Long errors are cut and marked instead of refused:** the message at 2,000 characters, the stack at 32,000, the route at 2,048. A report may be 1 MB instead of 100 KB.
- **The limit of 20 messages a minute holds for each notifier process,** as before. Two notifiers can send 40 a minute together, so run one unless you need a second for availability.

## Upgrading

Follow section 7 of [the deployment guide](../deploy/DEPLOYMENT_GUIDE.md). Migration 010 only adds tables and columns. New errors can't be stored while it builds an index on the stored ones, usually for a few seconds. Then give the errors that are already stored their issues, at any time and as often as you like:

```bash
sentinel run --rm -T api node packages/api/dist/scripts/backfillIssues.js
```

## Rolling back to Phase 1

Roll back as described in section 7 of the deployment guide. The Phase 1 version works with the new tables, and nothing is lost. Errors that arrive meanwhile have no issue. Run the command above after you upgrade again.

# Phase 1, "Reliable pipeline"

## Old history is deleted

**The worker deletes old rows from its first minute on.** Export what you want to keep before you upgrade, or soon enough after it:

| Rows | Kept |
|---|---|
| Checks | 35 days |
| Error events | 30 days |
| Finished jobs | 7 days, failed ones 30 days |
| Sessions | 7 days after they expire |
| Incidents, their timelines and the audit log | For good |

To export before upgrading, stop the old worker, run the migration and then the export with the new image, before you start the new worker:

```bash
sentinel stop worker
sentinel run --rm migrate
sentinel run --rm -T worker node packages/worker/dist/scripts/exportHistory.js checks > checks.ndjson
sentinel run --rm -T worker node packages/worker/dist/scripts/exportHistory.js errors > errors.ndjson
```

Each line is one row as JSON. `--before 2026-12-01` limits it to older rows. `deploy.sh` also saves the whole database before every upgrade.

## What you will notice

- **The notifier needs `DATABASE_URL`.** `compose.production.yml` and `docker-compose.yml` set it. Without it the notifier refuses to start.
- **Notifications are retried** up to 8 times over 31 to 63 minutes. After that they are marked failed, on the incident page and in `sentinel exec notifier node packages/notifier/dist/scripts/notifications.js failed`. `retry <incident-id>` or `retry --all` sends them again, `test` sends a test message. Above 20 messages a minute the rest arrive as one summary.
- **Slack gets one test message a week,** so a deleted webhook is noticed before an incident. `WEEKLY_TEST_MESSAGE=false` stops it.
- **Sentinel reports its own problems** to the same channel: late checks, waiting or failed messages, slow notifications, API errors and overdue backups. The last one starts with the first backup made by the new version.
- **`HEARTBEAT_URL` is new and optional.** The worker calls it every minute while everything works. Give it the address of a monitoring service elsewhere, because a server that is down can't report itself.
- **Incidents end when their rule is disabled or deleted,** and after `recoveryCount` good checks in a row, 1 to 20. Each sends one "resolved" message.
- **A check result that is older than 10 minutes opens no incident,** for example after a long outage. It still counts for uptime.
- **A latency rule waits for a full window** of successful checks before its first alert.
- **Messages that can't be handled** go to a dead-letter stream instead of blocking the others: `sentinel exec worker node packages/worker/dist/scripts/deadLetters.js list`, then `replay <stream> <id>`. Checks older than 35 days are refused.
- **Services can have several API keys.** Existing keys keep working. Create a new one, move your app to it, then revoke the old one.
- **Several collectors, workers and notifiers can run at once.** The limit of 5 checks at a time per host now counts addresses, for each collector.
- **The worker, collector and notifier survive a Postgres outage** and continue by themselves.
- **Metrics:** `/metrics` and `/readyz` answer on ports 9101 (API), 9102 (collector), 9103 (worker) and 9104 (notifier), only inside the Compose network. nginx answers 404 for both.

## Upgrading

Follow section 7 of [the deployment guide](../deploy/DEPLOYMENT_GUIDE.md). Migration 008 only adds tables and columns. It locks the services table for a moment and gives up after 5 seconds if something else holds it; then run it again.

## Rolling back to Phase 0

Deploy the earlier commit. It works on the migrated database, with these differences until you go forward again:

- Notifications that wait in the job queue are not sent, because the old notifier doesn't read it. They are sent after going forward, unless the incident has ended by then.
- The old version has no key page. Keys made by Phase 1 don't work in it, except the first key of each service.
- After going forward, services that the old version created get their schedule and key within a minute.

# Phase 0, "Correct and safe"

## What you will notice

- **Uptime figures drop to their true value.** They used to look at the newest 500 to 2,000 checks only, so older failures disappeared. A service with 500 good checks after a day of failures showed 100% and now shows 17.37%.
- **Services can be `UNKNOWN`,** with `null` uptime, when no check has arrived for 3 intervals or none ever has. They used to show `UP` and 100%. API clients must accept both.
- **Invalid input is rejected with 400.** Check intervals must be 5 to 86,400 seconds, timeouts 100 to 60,000 ms and below the interval, status codes 100 to 599, and IDs must be UUIDs. Alert rules are checked by type. Existing services outside these limits keep running.
- **Every error has one shape:** `{ "error": { "code", "message", "details"?, "requestId" } }`. Alert-rule and "not found" errors used `{ "error": "text" }` before.
- **The API answers 503 while Postgres is down** and recovers by itself. It used to exit.
- **`coverage` is new.** It says how much of each window the checks account for, from 0 to 1.
- **Some monitoring targets are refused.** Cloud metadata, link-local and reserved addresses are always blocked, as are Sentinel's own Postgres and Redis, URLs with a user name or password, and more than 3 redirects. A check that was allowed before then fails with "Target is not allowed".
- **Private networks stay allowed for one release** while `MONITOR_ALLOWED_PRIVATE_CIDRS` isn't set, and the API and collector log a warning. List the ranges you need now. The production template sets it to empty, which blocks them all.
- **A slow service is never checked twice at once.** The skipped check shows as missing coverage. At most 50 checks run at a time, 5 per host.
- **Failure messages changed.** Network errors now read `Request failed (ECONNREFUSED)` instead of `fetch failed`.
- **Production refuses to start with an unsafe secret:** missing, shorter than 32 characters, published in this repository, or a `CHANGE_THIS` placeholder. It also refuses while any account still has the published default password.
- **There is no default password any more.** An empty database gets one admin with `SENTINEL_ADMIN_PASSWORD`, or with a generated password that is printed once. New passwords need 12 to 72 characters.
- **Accounts have a role.** Every existing account becomes an admin. Viewers can read everything except query strings in service URLs, and change only their own password. Admins manage accounts through `/v1/users`.
- **Requests are limited.** Login: 5 a minute per account and address together, 20 per address. Refresh: 30 per address. Signed-in users: 300 reads and 60 writes a minute. Error reports: 600 a minute per service key, 100 at once. Above that the API answers 429 with `Retry-After`. Set `TRUST_PROXY_HOPS=1` behind a reverse proxy, or all users share the proxy's address.
- **Production uses `compose.production.yml` alone.** `docker-compose.prod.yml` is gone. Only ports 80 and 443 are open, Redis has a password and keeps its data, and containers run as a normal user. Settings come from the new `.env.production.example`; the old file's `DATABASE_URL`, `REDIS_URL` and `NEXT_PUBLIC_API_URL` are no longer read.
- **With `NODE_ENV=production` the API no longer migrates the database.** `compose.production.yml` does it in a step of its own. Without Compose, run `node packages/api/dist/scripts/migrate.js` before starting the API.
- **Everyone signs in again once.** Sessions moved into the database. They last 7 days without use and 30 days at most, end on logout, password change and when an account is disabled, and end completely when a replaced refresh token is used again.
- **The refresh token is only a cookie now,** `HttpOnly`, `Secure` and `SameSite=Strict`. The login response has no `refreshToken`, and `/v1/auth/refresh` ignores its body. Without HTTPS, browsers keep the cookie only for `localhost`.
- **`ALLOWED_ORIGINS` is required in production:** the dashboard's address, for example `https://sentinel.example.com`. `compose.production.yml` sets it. `JWT_REFRESH_SECRET` is no longer read; keep it for one release in case you roll back.
- **Live updates need a login.** Socket.IO clients send the access token as `auth.token`, are disconnected when it expires, and get `UNAUTHORIZED` without one. REST and sockets accept browsers from `ALLOWED_ORIGINS` only.
- **Next.js 15 replaces 14** in the dashboard. Nothing to do.
- **Services can be edited and deleted** by admins, in the dashboard and through `PATCH` and `DELETE /v1/services/:id`. Deleting removes all checks, errors, rules and incidents of the service.

## Before upgrading

1. **Check your alert rules.** From the new version's directory, with `DATABASE_URL` set: `npm run rules:check -w @sentinel/api`. It lists rules outside the new limits and changes nothing. The worker skips rules it can't evaluate and logs a warning. `-- --apply` disables those, but an incident that is open at that moment stays open until Phase 1.
2. **Replace a default password.** With `DATABASE_URL` set: `npm run user:reset-password -w @sentinel/api -- --email <email>`. It works before the migration and prints the new password once. Set `SENTINEL_NEW_PASSWORD` to choose it yourself.
3. **Create a new `JWT_SECRET`** with `openssl rand -hex 32` if yours is short or came from an example. Everyone has to sign in again.
4. **Moving from the old production overlay.** Stop the old stack with `docker compose -f docker-compose.yml -f docker-compose.prod.yml down`, **without `-v`**, before you check out the new version. The new file uses the same project name and Postgres volume when it runs from the same folder name, `sentinel`; check with `docker volume ls`. The old database password was `postgres`: change it as described in the deployment guide, and set the same value as `POSTGRES_PASSWORD`. Certificates that certbot made on the host stay in `/etc/letsencrypt`: set `TLS_DIRECTORY=/etc/letsencrypt` and remove `COMPOSE_PROFILES`, or request a new one.

## Upgrading

1. **Back up first** and check that the file can be read: `pg_dump -Fc sentinel > before-phase-0.dump`, then `pg_restore --list before-phase-0.dump`. Let the dump finish before you migrate, because a long read makes migration 007 stop after 5 seconds.
2. Follow [the deployment guide](../deploy/DEPLOYMENT_GUIDE.md) from section 2, with your existing database volume. Migration 007 runs in a step of its own.
3. Migrations need a direct connection to Postgres, not a transaction-pooling proxy such as PgBouncer.
4. Afterwards set up nightly backups, section 8 of the guide.

## Rolling back

- Between versions from Phase 0 on, deploy the earlier commit. See section 7 of the guide.
- To the version before Phase 0: it runs on the migrated tables, but it ignores roles, so every viewer could change everything. Do it only where nobody else can reach the server, or if there are no viewers. It needs `JWT_REFRESH_SECRET` and its old Compose files. Everyone signs in again.
- The previous API returns 500, not 400, for intervals and timeouts outside the database's limits.
