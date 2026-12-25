# Sentinel: system design

Sentinel checks HTTP services on a schedule, groups the errors that applications report, opens incidents, and alerts in Slack. It is self-hosted: one server, Docker Compose, one team.

**[M]** marks a measurement, **[E]** an estimate. Everything was measured on one laptop (Intel i5-1235U, 12 threads, 16 GB, Windows 11; Docker with 12 threads and 7.6 GB; Postgres 16 with default settings and 1 GB, fsync on; Redis 7 with 256 MB), with load generator and system side by side. These are not capacities of a production server. Conditions are in the [Phase 2 report](redesign/PHASE_2_COMPLETION_REPORT.md). Sentinel hasn't been run in production.

## 1. Requirements

- Check 100 services every 30 s, start checks within 5 s of their time, and alert within 30 s of the deciding check.
- Never lose a check result that reached Redis because a worker or Postgres fails, and never count one twice.
- Exact uptime over 24 hours, 7 and 30 days. Missing data shows as missing coverage, not as "up".
- Service list under 200 ms and 30-day metrics under 50 ms, both p95.
- Alerting works without the AI part, and AI is off by default.

Not a goal: more than one region, more than one tenant, or surviving the loss of the server without a restore.

## 2. Architecture

```mermaid
flowchart LR
  APP[Your apps + SDK] -->|errors| NG[nginx]
  B[Browser] --> NG
  NG --> UI[dashboard]
  NG --> API[api, 1 or 2]
  COL[collector] -->|HTTP checks| T[(Your services)]
  PG[(Postgres)] -->|due checks| COL
  COL -->|results| R[(Redis streams)]
  R --> W[worker]
  W -->|check, rollup, incident, job in one transaction| PG
  API <--> PG
  API <-->|limits, live updates| R
  PG -->|jobs| N[notifier] --> S[Slack]
  PG -->|jobs| AI[ai-worker] -.->|off by default| G[Groq]
```

Postgres is the source of truth and the job queue. Redis holds only what is on its way, and counters.

## 3. The path of one check

1. A **collector** claims due services with `FOR UPDATE SKIP LOCKED` and moves their next due time, in one transaction.
2. It sends the request through a client that refuses internal addresses, and appends the result to the stream `checks:raw`.
3. A **worker** reads it as a member of a consumer group and opens one transaction: lock the service row, insert the check, add it to the 5-minute rollup, evaluate the rules, open or resolve the incident, write the notification job.
4. After the commit it acknowledges the message and publishes a live update.
5. The **notifier** claims the job and posts to Slack, with retries. The browser refreshes through Socket.IO.

## 4. Delivery guarantees and idempotency

| Step | Guarantee | How |
|---|---|---|
| Schedule to collector | At most once | The claim commits before the request. A crash in between shows as a gap in coverage |
| Collector to worker | At least once | Consumer group, acknowledged after the commit. After 60 s another worker takes over |
| Effect in Postgres | Once per check | `UNIQUE (service_id, checked_at)`. A repeated message inserts nothing and skips rollup and rules |
| Notification | At least once | Job in the same transaction as the incident. A crash after Slack accepted can send it twice |

Limits: Redis flushes to disk every second, so a crash of the server can lose about the last second. The stream keeps about 100,000 messages; a longer backlog loses the oldest, and an alert comes at half of that.

**[M]** 102 workers killed at random points: 0 of @@CHAOS@@ checks lost, 0 counted twice.

## 5. Data model

| Table | Key | Kept |
|---|---|---|
| `services`, `alert_rules`, `check_schedules` | `id`; one schedule per service | until deleted |
| `checks` | unique `(service_id, checked_at)` | 35 days |
| `check_rollups_5m` | `(service_id, bucket)`: total, ok, covered seconds, latency histogram | 35 days |
| `check_rollups_1d` | same | 400 days |
| `error_events`, `issues` | issue unique by service and fingerprint | 30 days; issues for good |
| `incidents`, `incident_events` | at most one open incident per rule (partial unique index) | for good |
| `jobs`, `investigations` | type, state, lease | finished jobs for a few days |

**A daily rollup row is also a proof:** it is written only after the day's 5-minute rows were compared with the raw checks. Readers use a day's rollups only if that row exists, and read raw checks for the rest, always including today. So after an upgrade, a rollback or a failed backfill, pages get slower but never wrong.

## 6. Scaling each component

| Component | How | What limits it |
|---|---|---|
| collector | More containers; `SKIP LOCKED` splits the work | 50 checks started per second each, by a setting. **[M]** 1: 50/s, 2: 99/s |
| worker | More containers in the consumer group; order matters only within a service, whose row lock keeps it | Round trips and commits. **[M]** 1: 117/s, 2: 177/s, 4: 275/s |
| api | `compose.scale.yml` runs two behind nginx. Sessions are in Postgres, limits and live updates in Redis | Queries in Postgres. Socket.IO polling needs the same API for all its requests, so nginx picks by client address there |
| notifier | One. A second one doubles the Slack rate limit | 20 messages a minute, by a setting |
| Postgres | Bigger server | The first shared limit: commits, then memory for a month of checks |
| Redis | Bigger server | Far from its limit: **[M]** at most 0.15 cores |

**The first bottleneck [M].** Storing a check runs its statements in under 1 ms, 0.2 ms of it for the rollup. The rest is about ten round trips and one flush to disk for each check. With one worker its own waiting dominates, so a second one helps (1.5 times). With four (2.4 times), Postgres uses 2.6 cores and transactions queue to write the log. More workers bring less and less until several checks share a commit.

**Overload [M].** At twice the capacity of one worker for 20 s the backlog grew to 2,371 checks and drained in 20 s. All 5,237 were stored once. Alerts are late during a backlog, but nothing is lost.

**Reads [M],** with 100 services and 8.64 million checks, p95:

| | Before | With rollups | Target |
|---|---|---|---|
| Service list | 2,833 ms | 229 ms | 200 ms, **missed** |
| One service, 30 days | 794 ms (whole page) | 57 ms (metrics) | 50 ms, **missed** |

What is left in the list is mostly sorting 280,000 latencies for exact 24-hour percentiles.

## 7. Capacity estimate

For 100 services every 30 s:

- **Checks:** 100 / 30 = 3.3 a second, 288,000 a day. One worker stored 117/s **[M]**, about 35 times as much.
- **Raw rows:** 288,000 × 35 days = 10.1 million. **[M]** 8.64 million took 2,292 MB with indexes, 278 bytes each, so about 2.8 GB **[E]**.
- **5-minute rows:** 100 × 288 × 35 = 1.0 million. **[M]** 864,100 took 183 MB, so about 215 MB **[E]**. Daily rows: 100 × 400 = 40,000, about 10 MB **[E]**.
- **Longest worker outage:** 100,000 messages / 3.3 = 30,000 s, about 8 hours **[E]**.
- **Collector:** 50/s × 30 s = 1,500 services each at most **[E]**, if the targets answer fast.

## 8. What happens when something fails

| Failure | Effect | Recovery |
|---|---|---|
| Worker | Messages wait | Another one takes over after 60 s; nothing counts twice |
| Collector | Checks are missing, coverage drops, a self-alert opens | Starts again; missed checks aren't made up |
| Postgres | API answers 503; results wait in Redis | Backlog drains |
| Redis | No new checks and no live updates; reported errors are still stored | Reconnects |
| One of two APIs | **[M]** 0 of 2,479 requests failed while one was stopped and later the other killed, at 55 requests/s. A kill can cut off requests in progress | nginx uses the other one |
| Slack | Jobs are retried with growing pauses, then marked as failed | Visible in the dashboard |
| Groq, or no key | The report from fixed rules stays | None needed |
| The server | Everything stops | Restore last night's encrypted backup: up to 24 h of data lost |

## 9. Trade-offs

- **Redis Streams, not Kafka:** one small process that is needed anyway for limits and live updates. Price: bounded length, and up to a second of loss.
- **Jobs in Postgres, not in a queue product:** an incident and its notification commit together. Price: polling, and load on the database.
- **One transaction per check, not batches:** simple, and one bad message can't hold up others. Price: a flush for each check, the first bottleneck.
- **Rollups written with the check, not by a nightly job:** always current. Price: 0.2 ms per check and 8% more storage.
- **Histograms, not all latencies:** percentiles over 7 and 30 days are estimates and labelled so. Uptime stays exact.
- **One server:** cheap and easy to run. Price: no failover.

## 10. With more load (all estimates)

**10 times: 1,000 services, 33 checks/s.** Workers and collector have room: 33/s is under a third of one worker here. Storage grows to about 30 GB, which no longer fits in memory. The list would take seconds, so it needs paging and 24-hour percentiles from histograms. Delete old checks by dropping daily partitions instead of rows.

**100 times: 10,000 services, 333 checks/s.** That is more than four workers stored here. First store several checks per commit: 50 at a time would mean about 7 flushes a second instead of 333. Then partition `checks` by day, keep raw rows for a few days only, and run Postgres on its own server with a replica for reads. Raise the length of the stream, which would last only 5 minutes. About 7 collectors. Only beyond that, or with several regions, would Kafka or sharding by service be worth their upkeep.
