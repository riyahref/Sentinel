# Upgrade notes: Phase 0, "Correct and safe"

Read this before upgrading an existing installation. The order matters.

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

## Before upgrading

1. **Check your alert rules.** From the new version's directory, with `DATABASE_URL` set: `npm run rules:check -w @sentinel/api`. It lists rules outside the new limits and changes nothing. The worker skips rules it can't evaluate and logs a warning. `-- --apply` disables those, but an incident that is open at that moment stays open until Phase 1.

## Rolling back

- The previous API returns 500, not 400, for intervals and timeouts outside the database's limits.
