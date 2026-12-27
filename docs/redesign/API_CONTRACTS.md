# API contracts

Only new or changed endpoints are listed. Everything else keeps its current behaviour.

## 1. Conventions

**Authentication**

| Label | Meaning |
|---|---|
| `viewer` | Any signed-in user |
| `admin` | User with the admin role |
| `key:<scope>` | `X-Sentinel-Key` with that scope; the service comes from the key, never from the body |

**Errors**

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Invalid request body", "details": {}, "requestId": "..." } }
```

| Status | Code | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Bad body, query, path ID or JSON |
| 401 | `UNAUTHORIZED` | Missing or invalid credentials |
| 403 | `FORBIDDEN` | Role or scope not sufficient |
| 404 | `NOT_FOUND` | No such record |
| 409 | `CONFLICT` | State does not allow the action |
| 413 | `PAYLOAD_TOO_LARGE` | Body over the limit |
| 429 | `RATE_LIMITED` | With a `Retry-After` header |
| 503 | `UNAVAILABLE` | Postgres unreachable |

These apply to every endpoint, so sections below list only special cases.

**Rate limits**

| Group | Limit |
|---|---|
| Login | 5 a minute per account **and** address together, 20 per address. Many addresses failing on one account add delay and an alert, never a lockout |
| Refresh | 30 a minute per address |
| Signed-in reads / writes | 300 / 60 a minute per user |
| Error ingest | 600 a minute per key, burst 100 |
| Deploy events | 30 a minute per key |
| Manual investigation | 5 an hour per user |

Limits are token buckets: the full number may arrive at once and refills evenly. An IPv6 /64 counts as one address. Changing a password allows 5 attempts a minute per user. While Redis is down, each API process counts for itself. (Clarified 2026-12-24, task 0.11.)

**Paging:** `?limit=` (default 50, maximum 200) and `?before=<cursor>`. The `X-Next-Cursor` header is present when more rows exist.

**Unknown fields** in request bodies are ignored, as they are today.

**Viewers** don't see query strings in service URLs, since these can hold tokens.

## 2. Phase 0

| Endpoint | Auth | Contract |
|---|---|---|
| `PATCH /v1/services/:id` | admin | Any of `name`, `url`, `checkIntervalSeconds` (5-86400), `expectedStatusCode` (100-599), `timeoutMs` (100-60000, below the interval). Returns the service |
| `DELETE /v1/services/:id` | admin | 204. Deletes all its data; the dashboard asks for the name first |
| `POST /v1/services` (changed) | admin | Same body with the ranges above. 400 `TARGET_NOT_ALLOWED` for blocked addresses |
| `GET /v1/services`, `/:id` (changed) | viewer | `status` may be `UNKNOWN`. `uptime` values may be `null`. Adds `coverage` with the same keys |
| `POST /v1/auth/login` (changed) | none | Sets the refresh token as an `HttpOnly` cookie. The body is `{ accessToken, user: { id, email, role } }`, without the refresh token (Gate A, G3) |
| `POST /v1/auth/refresh` (changed) | refresh cookie | Rotates the cookie and returns an access token. Within 30s, a token already rotated returns an access token **only**, never a new refresh token. After that, reuse ends the whole session family. Sessions last 7 days without use and at most 30 days. A missing or unknown `Origin` gets 403 |
| `POST /v1/auth/password` | viewer | `{ currentPassword, newPassword (min 12) }` → 204; ends other sessions |
| `POST /v1/auth/logout` | refresh cookie | 204, safe to repeat. `Origin` is checked |
| `GET /v1/auth/me` (changed) | viewer | `{ user: { id, email, role } }`, read from the database |
| `GET /v1/users` | admin | List of `{ id, email, role, disabled_at, created_at }`; the two calls below return the same shape |
| `POST /v1/users` | admin | `{ email, password (min 12), role }` → 201; 409 if the email exists |
| `PATCH /v1/users/:id` | admin | `{ role?, disabled? }`. Disabling ends sessions. 409 for the last active admin |

**Monitoring targets** (added 2026-12-24, task 0.7). A name that doesn't resolve is accepted, since the service may be down. The collector checks the address again for every connection.

**Uptime, coverage and status** (added 2026-12-24, task 0.4)

- `uptime` is a percentage over every check in the window, or `null` without checks.
- `coverage` runs from 0 to 1: checks × current interval ÷ window. The window starts at service creation for a younger service, and the value is capped at 1. Changing the interval distorts it until the window has passed. Phase 2 stores the real covered time.
- `status` is `UNKNOWN` without checks, or when the latest is older than 3 intervals.
- `latency` stays `0` without checks in the last 24 hours, as before. Read it together with `uptime["24h"]`, which is then `null`.

**Alert-rule bodies (changed)** are validated by type:

```json
{ "type": "consecutive_failures", "config": { "count": 3 }, "enabled": true }
{ "type": "latency_p95_threshold", "config": { "thresholdMs": 500, "sampleWindow": 20 } }
{ "type": "error_rate_threshold", "config": { "maxErrors": 5, "windowSeconds": 300 } }
```

Limits (added 2026-12-24, task 0.5): `count` 1-20; `thresholdMs` 1-60000; `sampleWindow` 5-200, default 10; `maxErrors` 1-100000; `windowSeconds` 60-3600, default 300. `count`, `thresholdMs` and `maxErrors` are required. `PATCH` checks `config` only when it is sent, and changing `type` needs a new `config`.

`timeoutMs` may be omitted on `POST /v1/services`. The default is 5000, or one second below the interval when that is lower. A value that is sent is never changed: it is accepted or rejected.

`?range=` on checks and errors accepts `1h`, `24h`, `7d` and `30d`. Other values return 400; they used to mean `24h`.

`recoveryCount` (1-20) is added in phase 1 and `slo_burn_rate` in phase 2. Creating a rule for a missing service returns 404, not 500. Writes require admin.

**Socket.IO (changed):** connect with `auth: { token }`. Without a valid access token, the connection is refused.

## 3. Phase 1

| Endpoint | Auth | Contract |
|---|---|---|
| `GET /readyz`, `GET /metrics` | none, on an internal port of their own that nginx never forwards | 200, or 503 naming the failed dependency. Prometheus text. `/healthz` stays as the liveness check |
| `GET /v1/services/:id/api-keys` | admin | Metadata only |
| `POST /v1/services/:id/api-keys` | admin | `{ name, scopes[] }` → 201 with `key`, shown once |
| `DELETE /v1/api-keys/:id` | admin | Revokes; 204 |
| `GET /v1/incidents?status=open\|resolved&serviceId=` | viewer | Newest first across services. Paged with `limit` (1 to 100, default 50) and `before` (an incident ID); the header `X-Next-Cursor` holds the next `before` until the last page |
| `GET /v1/incidents/:id` | viewer | Incident with `rule` (null before Phase 1), `events` and `deliveries`. `actor_email` is filled for admins only |
| `POST /v1/incidents/:id/acknowledge` | admin | 200, safe to repeat; 409 if resolved |
| `POST /v1/services/:id/alert-rules`, `PATCH /v1/alert-rules/:id` (changed) | admin | Accept `recoveryCount`, 1 to 20 (default 2 for new rules), and return `recovery_count`. Disabling a rule resolves its open incident |
| `DELETE /v1/alert-rules/:id` (changed) | admin | Still 204, but archives the rule and resolves its open incident |

There is no manual "resolve". An unhealthy service would reopen at once, and disabling the rule already covers that need.

New socket event: `incident:changed` with `{ incidentId, serviceId, status }`.

## 4. Phase 2

| Endpoint | Auth | Contract |
|---|---|---|
| `GET /v1/services/daily` | viewer | `{ from, days: 30, services: [{ id, total: number[], ok: number[] }] }`: the exact numbers of checks and successful checks of every service per day in UTC, oldest first. The last entry is today, so far. A `total` of 0 means that no check ran. Added for the redesign of the dashboard |
| `GET /v1/services/:id/metrics?range=24h\|7d\|30d` | viewer | `{ range, uptime, coverage, latency: { p50, p95, p99, estimated }, series: [{ t, total, ok, p95 }] }`, at most 362 points, one per 5 minutes, 30 minutes or 2 hours. Default `24h`. Uptime and numbers of checks are exact. Percentiles are exact for `24h` and `estimated: true` otherwise. They and `uptime` are null without checks |
| `GET /v1/services/:id/slo` (not built) | viewer | `{ objective, windowDays, actual, coverage, budgetRemaining, burnRate: { "1h", "6h" } }`; 404 if not set |
| `PUT /v1/services/:id/slo` (not built) | admin | `{ objective: 0.9 to below 1, windowDays: 7\|28\|30 }`; creates or replaces. 400 on the burn-rate rule when it could never fire |
| `DELETE /v1/services/:id/slo` (not built) | admin | 204; 409 while a burn-rate rule uses it |
| `GET /metrics` | private network | Prometheus text; blocked at nginx |

## 5. Phase 3

`POST /v1/errors` keeps its contract and returns `issueId` as well. An `occurredAt` more than 5 minutes in the future is replaced by the server's time, and the answer is still 201. New optional fields: `release` (64 characters) and `errorType` (128), both stored. Limits: message 2,000 characters and stack 32,000. Route 2,048. Longer values are cut and marked, not rejected, and zero bytes are replaced. The body may be 1 MB. A `release` or `errorType` that isn't text is ignored, because older clients could send any field.

| Endpoint | Auth | Contract |
|---|---|---|
| `GET /v1/services/:id/issues?status=&sort=priority\|recent` | viewer | `recent` is paged. `priority` returns the top 100 only, because the score changes with time. Items have title, counts, first and last seen, `isNew`, `isRegressed`, `priority` |
| `GET /v1/issues/:id` | viewer | Issue with fingerprints and releases. The releases come from its newest 1,000 events |
| `GET /v1/issues/:id/events` | viewer | Paged events, 20 by default and at most 50, because each can hold a long stack |
| `PATCH /v1/issues/:id` | admin | `{ status: "open"\|"resolved"\|"ignored" }`. Returns the issue. Any change ends `isRegressed` |

## 6. Phase 4

**`POST /v1/deploys`** · `key:deploys:write`

```json
{ "version": "2026.12.23-1", "commitSha": "db6ba4f", "summary": "Add checkout retry", "deployedAt": "2026-12-23T10:00:00Z" }
```

201 when created, 200 when the same service, version and time already exist. `summary` is at most 500 characters. `deployedAt` can't be more than 5 minutes in the future.

| Endpoint | Auth | Contract |
|---|---|---|
| `GET /v1/services/:id/deploys` | viewer | Paged |
| `GET /v1/services/:id/dependencies` | viewer | `{ dependsOn: [{ id, name }] }` |
| `PUT /v1/services/:id/dependencies` | admin | `{ dependsOn: [serviceId] }` replaces the list, up to 20 |
| `GET /v1/runbooks?q=`, `GET /v1/runbooks/:id` | viewer | Search and read |
| `POST`, `PUT`, `DELETE /v1/runbooks/:id` | admin | `{ title, bodyMd (max 50000), ruleTypes[], serviceIds[], version }`. `PUT` returns 409 if `version` is out of date |
| `POST /v1/incidents/:id/investigations` | admin | 202 with the run, or 200 with the run already active. 409 `AI_DISABLED`; 429 `AI_BUDGET_EXHAUSTED`. The heuristic report exists in both cases |
| `GET /v1/incidents/:id/investigations` | viewer | List without steps |
| `GET /v1/investigations/:id` | viewer | Both reports, saved evidence, steps (admin only), model, prompt version, requests and tokens |
| `PUT /v1/investigations/:id/feedback` | admin | `{ verdict: "correct"\|"partly"\|"wrong" }` |
| `PUT /v1/incidents/:id/confirmed-cause` | admin | `{ category, cause }`; works without an investigation |

`PATCH /v1/services/:id` also accepts `aiEnabled`.
New socket event: `investigation:changed` with `{ investigationId, incidentId, status }`.

## 7. Phase 5

`PATCH /v1/services/:id` also accepts `isPublic`.

| Endpoint | Auth | Contract |
|---|---|---|
| `GET /v1/suggestions?status=pending` | viewer | Paged |
| `POST /v1/suggestions/:id/decision` | admin | `{ decision: "accept"\|"reject"\|"revert" }`; 409 if the state changed |
| `POST /v1/incidents/:id/postmortem` | admin | 202; incident must be resolved |
| `GET`, `PATCH /v1/incidents/:id/postmortem` | viewer, admin | `PATCH { finalMd?, status? }` |
| `GET /v1/status` | public | Services with `isPublic`: name and status only, never URLs. Cached for 30s. The page itself is a dashboard route, `/status` |

**Outgoing webhooks:** headers `X-Sentinel-Timestamp`, `X-Sentinel-Delivery` (stable across retries) and `X-Sentinel-Signature: v1=HMAC-SHA256(secret, timestamp + "." + body)`. Receivers should reject timestamps older than 5 minutes.
