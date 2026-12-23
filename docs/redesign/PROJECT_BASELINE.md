# Project baseline

What Sentinel is today, checked against the code and by running it. Commit `db6ba4f`, 23 December 2026.

**How it was checked.** Source was read in full for the API, collector, worker, notifier, shared package and SDK, and in part for the dashboard. The services were then built in a scratch copy and run against a disposable Postgres 16.16 and Redis 7.0.15. Nothing ran against a real environment. Experiments are numbered E1-E16 and cited across these documents.

## 1. System today

| Area | Verified state |
|---|---|
| Repository | npm workspaces: 6 packages and 1 Next.js app, TypeScript |
| API | Express 4, layered routes / controllers / services / repositories, Zod validation, Socket.IO |
| Pipeline | Collector (in-memory timers) → Redis Stream `checks:raw` → worker → Postgres → `notifications:raw` → notifier → Slack |
| Database | 6 tables: `services`, `checks`, `error_events`, `alert_rules`, `incidents`, `users`; raw SQL through `pg` |
| Auth | JWT access (15m) and refresh (7d) tokens for operators; hashed API key per service for error ingestion |
| Caching | None. Redis is used for streams and pub/sub only |
| AI | None. No model SDK, prompt or embedding exists |
| Delivery | Dockerfile per service, Compose, GitHub Actions CI, SSH deploy workflow |

```mermaid
flowchart LR
  APP[App + SDK] -->|POST /v1/errors| API
  DASH[Dashboard] -->|REST + Socket.IO| API
  COL[Collector] -->|GET| T[(Targets)]
  COL -->|checks:raw| R[(Redis)]
  API -->|errors:raw| R
  API <--> PG[(Postgres)]
  COL -->|list services| PG
  R --> W[Worker] --> PG
  W -->|notifications:raw| R
  W -->|pub/sub| R --> API
  R --> N[Notifier] --> S[Slack]
```

## 2. Status by capability

**Implemented and working** (seen running, or covered by passing tests)
- Login, access tokens, service creation and listing, error ingestion with API keys.
- The three rule evaluators as pure functions.
- The normal path from check to incident to notification attempt.
- Duplicate check messages are ignored through `UNIQUE (service_id, checked_at)`. This is a sound base and is kept.
- API keys are random and stored as SHA-256 hashes. SQL is parameterised throughout.
- Graceful shutdown handlers exist in the collector, worker and notifier.

**Implemented but incomplete**
- Alert rules: API exists, but there is no dashboard screen and config is not validated.
- Refresh tokens: issued and checked, but revocation does not work (E2).
- Incidents: open and resolve only. No acknowledgement, timeline or single-incident endpoint.
- Services: create and read only. There is no edit, delete or key rotation.
- Deployment: files exist, but every recorded deploy run failed. The latest log says `missing server host`.

**Present but insufficient**
- Uptime and latency figures (E5), stream recovery (E7, E9), notification delivery (E11), collector scheduling (E14, E15), production config (E16).
- Logging is structured, but has no request or trace ID.
- `/healthz` always returns ok and does not check Postgres or Redis.

**Missing entirely**
- Metrics, tracing, rate limiting, retention, backups, audit records, roles, SLOs, error grouping, deploy tracking, status pages and every AI capability.

**Not verified**
- Docker image builds and the full Compose stack (no Docker daemon was available).
- Real Slack delivery, TLS setup, and any production host.
- Dashboard behaviour in a browser. Findings D1-D3 come from code and build output.
- `docs/process/*` claims. The build log was not used as evidence.

## 3. Experiments

| # | Test | Result | Meaning |
|---|---|---|---|
| E1 | Token forged with the secret in `docker-compose.yml` | **200** on `/v1/services` | Full login bypass wherever that secret is used |
| E2 | Old refresh token used after a new login | **200**, expected 401 | Sessions can't be revoked. bcrypt reads only 72 bytes, and a user's tokens share those bytes |
| E3 | Invalid UUID; malformed JSON | **500** for both | Client mistakes are reported as server faults |
| E4 | Service URL `http://169.254.169.254/...` | **201** | No SSRF protection |
| E5 | 24h of checks, latest 500 good and the rest bad | Reported **100%**, true **17.37%** | `LIMIT 500` covers about 4.2h at a 30s interval |
| E5b | Service never checked | Status `UP`, 100% uptime | Missing data is shown as healthy |
| E6 | Rule config `{"count":"abc"}` | **201** | It later fails with `NaN` in SQL. One `try` wraps the whole loop, so later rules on that service are skipped too |
| E7 | Consumer reads a message, then dies | 0 rows; message pending after the worker restarted | Lost until someone acts by hand |
| E8 | Socket.IO client with no token | Receives live events | Data exposure |
| E9 | Database error during ingest | Message acknowledged, 1 of 2 rows stored | Transient faults lose data permanently |
| E10 | 3 workers, 40 services, 30 failing checks each | **6 of 40** services had more than one open incident | Read-then-insert race |
| E11 | Slack endpoint returns 500 | 46 notifications, 46 attempts, 0 pending | No retry; alerts are lost |
| E12 | Disable a rule with an open incident | Incident stays open after a healthy check | It can never close |
| E13 | Delete a rule | Its incidents are deleted (0 left) | History is lost through `ON DELETE CASCADE` |
| E14 | 2 collectors, 1 service | 2 checks | Collector can't be replicated |
| E15 | Interval of 2,147,484s | **6,439 requests in about 11s** from 2 collectors | `setInterval` overflows to 1ms, so Sentinel floods the target |
| E16 | Rendered production Compose config | API keeps the public JWT secrets; API, collector and worker keep the default database password; ports 5432 and 6379 are published | `environment` in the base file overrides `env_file` |

E10 is a race, so the exact count varies between runs.

### From code and build output
- **D1** After a token expires, `authenticatedFetch` never stores the new one. When several requests fail together, the ones that don't perform the refresh call `logout()`. Users are likely to be logged out after about 15 minutes.
- **D2** `next build` fixes the `/v1` rewrite and `NEXT_PUBLIC_API_URL` at build time. The built output contains `localhost:3000`, so the runtime values in Compose have no effect.
- **D3** nginx sends dashboard traffic to port 3000, but the dashboard listens on 3001.
- **D4** `SLACK_WEBHOOK_URL` is not passed to the notifier in the development Compose file.
- **D5** Status uses the latest check however old it is. If the collector stops, everything stays `UP`.
- **D7** `.env.production` is not ignored by Git or Docker, and every production container receives the whole file.
- **D8** A missing Slack URL logs a warning and counts as success.
- **D9** The collector stores only `fetch failed` for network errors, so DNS and connection failures look the same.
- **D6** CI uses Postgres 15 and Compose uses 16. The deploy workflow does not wait for CI.

## 4. Tests

| Package | Tests | Statement coverage | Not covered |
|---|---|---|---|
| API | 27 pass | 71% | Alert-rule endpoints, incident and check reads, `server.ts` |
| Worker | 14 pass | 13% | Everything except the pure rules |
| Collector, notifier, SDK, dashboard | none | - | All of it |

The code that loses data or duplicates incidents has no automated tests.

## 5. Measured data volume

20 services, 30 days at a 30s interval, on a 4-core container:

| Measure | Result |
|---|---|
| Rows | 1,728,000 |
| Table with indexes | 462 MB, about 280 bytes per check |
| 30-day uptime and p95 for one service, raw rows | 107 ms |
| 30-day uptime for one service, 5-minute rollup | 2.2 ms |
| Rollup size (4-bucket prototype) | 24 MB, 172,820 rows |
| Delete one day of rows | 0.2 s |
| Migration 002 rebuilding its unique constraint, which happens on **every API start** | 1.0 s, blocking writes to `checks` |

Single runs, warm cache. Use them for order of magnitude only.

## 6. Dependencies

`npm audit --omit=dev` reports 13 packages: 2 critical, 9 high, 2 moderate. Direct dependencies affected are `next` (critical) and `zod` (high). Whether each flaw is reachable in Sentinel was not assessed.
