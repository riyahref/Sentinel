# Task breakdown

Size: **S** one focused change, **M** several files with tests, **L** should be split further when it starts. Every task includes its tests. A task is done when its check passes in CI.

## Phase 0

| ID | Task | Needs | Size | Check |
|---|---|---|---|---|
| 0.0 | **First:** make the deploy workflow manual | - | S | A push to `main` deploys nothing |
| 0.1 | Test setup with real Postgres 16 and Redis 7 for every package | - | M | E5, E10 and E11 reproduced as failing tests |
| 0.2 | Migration runner with history, checksum and lock | 0.1 | M | Old database upgrades; second start changes nothing |
| 0.3 | Migration 007 | 0.2 | S | Duplicates and bad intervals repaired |
| 0.4 | Uptime and latency in SQL, `UNKNOWN`, coverage | 0.1 | M | 17.37% case |
| 0.5 | Validate IDs, JSON, intervals and rule configs; one error shape | 0.1 | M | E3, E6, E15 |
| 0.6 | `packages/platform` with guarded HTTP client | 0.1 | M | Blocked-address table, redirect and rebinding tests |
| 0.7 | Use the guarded client in API and collector | 0.6 | S | E4 |
| 0.8 | Startup check for secrets and default password; password change and reset; first admin role | - | M | E1; empty database gets one admin |
| 0.9 | Sessions, rotation, logout, cookie | 0.3, 0.16 | L | E2, parallel refresh, reuse |
| 0.10 | Roles, user endpoints, access test for every route | 0.3 | M | Viewer can't write |
| 0.11 | Rate limits with fallback; `trust proxy` | - | M | Works with Redis stopped |
| 0.12 | Socket authentication and CORS allowlist | 0.9 | S | E8 |
| 0.13 | Service edit and delete, API and dashboard | 0.10 | M | Browser test |
| 0.14 | Dashboard session handling: store new token, single refresh | 0.9 | M | Parallel 401 test; reload stays signed in |
| 0.15 | Same-origin dashboard build; nginx port and socket paths | - | M | Stack test through nginx |
| 0.16 | Standalone production Compose file; TLS from environment; secrets per service | 0.15 | L | Only 80 and 443 published; HTTPS survives a redeploy |
| 0.17 | Upgrade vulnerable packages; audit in CI | 0.1 | M | N10 |
| 0.18 | Build images in CI; deploy after CI; rollback | 0.16 | M | Rehearsed on a test host |
| 0.19 | Backup and restore scripts | 0.16 | S | Restore test passes |

## Phase 1

| ID | Task | Needs | Size | Check |
|---|---|---|---|---|
| 1.1 | Migration 008 | 0.3 | S | Old API tests pass on it |
| 1.2 | Stream consumer with recovery and dead-letters | 0.6 | L | E7, E9, poison message |
| 1.3 | Job queue with leases and backoff | 1.1 | L | Expired owner can't finish a job |
| 1.4 | Ingestion transaction | 1.2, 1.3 | L | Kill test at each step |
| 1.5 | Incident manager: thresholds, timeline, reasons, rule locking | 1.4 | M | E10, E12, E13; disabling a rule during evaluation leaves nothing open |
| 1.6 | Notifier on jobs, with retries and combined messages | 1.3 | M | E11 |
| 1.7 | Collector scheduling and error codes | 1.1 | M | E14 with 3 collectors; no double check after downtime; an edited interval applies at once |
| 1.8 | Key endpoints and scoped lookup | 1.1 | M | Two keys during rotation |
| 1.9 | Incident endpoints and live events | 1.5 | M | Contract tests |
| 1.10 | Dashboard: rules, incident page, keys | 1.8, 1.9 | L | Browser test |
| 1.11 | Metrics, `/readyz`, heartbeat | 1.2, 1.3 | M | Each alert fires in a test |
| 1.12 | Maintenance loop: retention, error-rule backstop, schedule and key repair, self-alerts | 1.5 | M | Lost trigger still alerts; only one runner |
| 1.13 | Chaos script: 100 kills | 1.4-1.7 | M | 0 lost, 0 doubled |

## Phase 2

Built after phase 4, and only tasks 2.1, 2.2, 2.3 and 2.7, plus a test with two APIs. The others are not started. See the [completion report](PHASE_2_COMPLETION_REPORT.md).

| ID | Task | Needs | Size | Check |
|---|---|---|---|---|
| 2.1 | Migration 009; rollup write in ingestion | 1.4 | M | Random inputs match raw |
| 2.2 | Backfill and daily rollup | 2.1 | M | Running twice changes nothing |
| 2.3 | Metrics endpoint and charts | 2.2 | M | N4 |
| 2.4 | SLO endpoints and page | 2.2 | M | Budget examples |
| 2.5 | Burn-rate rule | 2.4 | M | Fires and clears on time |
| 2.6 | Tracing through streams and jobs | 1.2, 1.3 | M | One trace across services |
| 2.7 | Load test and published results | 2.3 | M | N1-N4 recorded |

## Phase 3

Built directly after phase 1. Phase 2 is postponed, and its migration 009 comes after 010.

| ID | Task | Needs | Size | Check |
|---|---|---|---|---|
| 3.1 | Labelled error pairs | - | M | At least 100 pairs |
| 3.2 | Fingerprint function | 3.1 | M | 95% precision, 80% recall. Missed: 90.9% and 75.0%, accepted by the owner; 91.9% and 81.0% on a new set after the review |
| 3.3 | Migration 010; ingest into issues | 1.1, 3.2 | M | 50 parallel first events, one issue |
| 3.4 | Issue endpoints, priority, regression | 3.3 | M | Contract tests |
| 3.5 | SDK fields and tests | 3.3 | S | Old SDK still works |
| 3.6 | Dashboard issue pages | 3.4 | M | Hostile text shows as text |

## Phase 4

| ID | Task | Needs | Size | Check |
|---|---|---|---|---|
| 4.1 | Migration 011; deploy, dependency and runbook endpoints | 3.3 | M | Contract tests |
| 4.2 | Evidence queries and heuristic report | 4.1 | M | Rule-by-rule tests |
| 4.3 | Fault lab with recorded scenarios | 4.1 | L | Faults reproduce |
| 4.4 | Eval runner; heuristic score | 4.2, 4.3 | M | Baseline published |
| 4.5 | `ai-worker`, read-only role, tools, redaction | 4.2 | L | Can't read another service |
| 4.6 | Agent loop, limits, budget, fake model | 4.5 | L | Every stop reason tested |
| 4.7 | Report checks and storage | 4.6 | M | False evidence IDs removed |
| 4.8 | Dashboard report and feedback; Slack update | 4.7 | M | Browser test |
| 4.9 | Tune on development set; one held-out run; model comparison | 4.4, 4.7 | L | Gate decision written down |

## Phase 5

| ID | Task | Needs | Size | Check |
|---|---|---|---|---|
| 5.1 | MCP server, after a token design is approved | 4.5 | M | Revoked token fails; read-only |
| 5.2 | Postmortem drafts | 4.7 | M | Figures match the database |
| 5.3 | Status page | 1.5 | M | No URLs exposed |
| 5.4 | Email and signed webhook | 1.6 | M | Signature and replay tests |
| 5.5 | Merge suggestions with undo | 3.3 | L | 95% precision on 200 suggested merges |

**Critical path to the main feature:** 0.1 → 0.2 → 0.3 → 1.1 → 1.3 → 1.4 → 3.3 → 4.1 → 4.2 → 4.5 → 4.6 → 4.7 → 4.9.
