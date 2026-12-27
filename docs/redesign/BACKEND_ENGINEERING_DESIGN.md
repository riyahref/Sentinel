# Backend engineering design

## 1. Two queues, two jobs

| | Redis Streams | Postgres `jobs` |
|---|---|---|
| Used for | `checks:raw`, `errors:raw` | notifications, investigations, embeddings, drafts |
| Nature | High volume, one result among many | Low volume, must not be lost |
| Guarantee | At-least-once while Redis survives | At-least-once, created in the same transaction as its cause |

Writing an incident to Postgres and a message to Redis can half-succeed. A `jobs` row in the same transaction can't. That gives the benefit of an outbox without a separate relay process. See ADR-002.

## 2. Check scheduling

Every second, each collector claims due services:

```sql
WITH due AS (
  SELECT service_id FROM check_schedules
  WHERE next_check_at <= now()
  ORDER BY next_check_at
  FOR UPDATE SKIP LOCKED LIMIT $1
)
UPDATE check_schedules cs
SET next_check_at = CASE WHEN cs.next_check_at + i.step > now() THEN cs.next_check_at + i.step
                         ELSE now() + i.step * (0.5 + random() / 2) END,
    last_claimed_at = now(), last_claimed_by = $2
FROM due JOIN services s ON s.id = due.service_id
  CROSS JOIN LATERAL (SELECT make_interval(secs => s.check_interval_seconds) AS step) i
WHERE cs.service_id = due.service_id
RETURNING s.*;
```

- `$1` is the number of free slots (default limit 50 in flight), so a slow target can't pile up work.
- After downtime, missed slots are skipped and the next check is spread randomly. This avoids two checks a second apart, and avoids every service being checked at the same instant.
- Editing a service updates its schedule in the same transaction: a new URL is due at once, and a new interval applies from now.
- If Postgres is down, nothing can be claimed, so checking stops. That is accepted: alerts need Postgres too. The time shows as a coverage gap, and the external heartbeat reports the outage.
- Failures store a code, such as `ENOTFOUND`, `ECONNREFUSED`, `ETIMEDOUT` or a TLS code. Today only the text `fetch failed` is kept, and the real cause is dropped.
- `check_schedules` is separate from `services`, so frequent updates don't compete with the row lock in section 3.
- A check that was claimed and then lost to a crash is a **gap**. Gaps are reported as missing coverage, never as success or failure.
- Response bodies are discarded after the headers. Redirects are followed up to 3 times, with each hop checked.

## 3. Check ingestion

One transaction per message:

1. `SELECT ... FROM services WHERE id = $1 FOR NO KEY UPDATE`. This makes work serial per service and still allows error inserts, whose foreign key takes a compatible lock. No row means the service was deleted: acknowledge and stop.
2. `INSERT INTO checks ... ON CONFLICT DO NOTHING RETURNING id`. No row means a repeat delivery: skip to the end.
3. Add to the 5-minute rollup, and to the daily row if the day already has one, which only late checks do.
4. If the check is under 10 minutes old, evaluate rules. Older checks, replayed after an outage, only fill in history.
5. Open or resolve incidents, write timeline events, enqueue jobs.
6. Commit, acknowledge, publish the live event.

A rule that throws is caught per rule with a savepoint and counted. Today one bad rule stops the rest (E6).

**Backstop:** a partial unique index allows one open incident per rule even if the lock is bypassed.

## 4. Stream consumer

A single implementation in `packages/platform`:

| Setting | Value | Reason |
|---|---|---|
| Consumer name | Stable per container, not random | Random names leave dead consumers behind |
| Recovery | `XAUTOCLAIM` every 30s, idle over 60s | Longer than any normal transaction |
| Retry cap | 5 attempts to handle a message, then `dlq:<stream>`. Counted by the consumer in `attempts:<group>:<stream>`, because the delivery count of Redis rises for everything that was read together | Closes the gap seen in M-U-Rony/uptime |
| Trimming | `MAXLEN ~ 100000` | About 8 hours at 100 services and 30s intervals |
| Connection | One dedicated client for blocking reads | A blocking read delays other commands on the same client |

**Error classes**
- *Poison* (invalid payload): dead-letter at once.
- *Infrastructure* (connection, timeout, deadlock): don't acknowledge. Stop reading until a `SELECT 1` succeeds, with backoff. This keeps an outage from using up every message's retries.
- *Unknown*: leave pending, so the cap applies.

A dead-letter entry keeps the original payload, error and delivery count. A CLI script lists and replays entries. No public endpoint is needed.

**Replays:** a check older than the raw retention (35 days in phase 1, section 12) is refused, because its original row may be gone and it would be counted twice.

**First start:** groups are created from `0`, not `$`, so messages sent before the worker's first start are read.

## 5. Job queue

```sql
WITH j AS (
  SELECT id FROM jobs
  WHERE queue = $1 AND status = 'queued' AND run_at <= now()
  ORDER BY run_at FOR UPDATE SKIP LOCKED LIMIT $2
)
UPDATE jobs SET status = 'running', attempts = attempts + 1,
  lease_token = gen_random_uuid(), lease_expires_at = now() + interval '60 seconds'
FROM j WHERE jobs.id = j.id RETURNING jobs.*;
```

- Workers renew the lease every 20s. Finishing requires the same `lease_token`, so a worker that lost its lease can't overwrite the new owner.
- Renewal and the expiry sweep also check the token.
- An expired lease returns to `queued`, or to `dead` once `max_attempts` is reached.
- Backoff: `base = min(30s x 2^(attempt-1), 1h)`, then wait `base/2` plus a random 0 to `base/2`. Notifications get 8 attempts, so retries last between 31 and 63 minutes. `Retry-After` can make a wait longer, never shorter. Investigations get 2.
- `dedupe_key` stops duplicate jobs, for example `incident:<id>:opened:slack`.
- Polling runs every second when busy and slows to 5s when idle.
- Payloads hold IDs only. Data is read fresh and no secrets are stored.

## 6. Notifications

A delivery row is unique per incident, channel and event. The notifier marks it sent only after a 2xx response. `429` honours `Retry-After`; other `4xx` codes fail at once; `5xx` and network errors retry.

**Rate.** At most 20 messages a minute for each channel in each notifier process; the rest become one summary. Several notifiers don't share this limit, so two can send 40. It exists to keep an alert storm from getting the webhook blocked, and one notifier is enough for that.

This is **at-least-once**. A crash after Slack accepts and before the update can repeat a message. Incoming webhooks have no idempotency key, so the message shows the incident ID to make a repeat recognisable. **Order.** The "resolved" job waits while "opened" for the same incident and channel is unsettled. The "opened" job re-reads the incident just before sending; if it has already resolved, one combined message goes out and the "resolved" job finishes without sending.

**A channel with no configuration is a failure**, not a success. Today a missing webhook URL only logs a warning.

## 7. Rules

| Type | Config | Note |
|---|---|---|
| `consecutive_failures` | `count` 1-20 | unchanged meaning |
| `latency_p95_threshold` | `thresholdMs`, `sampleWindow` 5-200 | needs a full window and ignores failed checks |
| `error_rate_threshold` | `maxErrors`, `windowSeconds` 60-3600 | the name stays for compatibility, though it counts errors rather than a rate |
| `slo_burn_rate` (new) | uses the service SLO | section 8 |

- `recovery_count` healthy evaluations in a row are needed to resolve. The incident stores `healthy_streak` and `last_evaluated_check_at`; only a newer check advances the streak, and a breach resets it. Existing rules keep 1; new rules default to 2 in the API. A failed check that doesn't break the rule resets it too. Error-count rules don't depend on checks, so their evaluations count when they are at least 30 seconds apart.
- Every rule change takes the service lock first. Otherwise a rule could be disabled while a worker is still evaluating it, leaving an incident that never closes.
- Disabling or deleting a rule resolves its open incident with that reason. Deleting archives the rule, so history remains (E12, E13).
- Rules stay as pure functions, extending the existing tested design.

**Error triggers.** Error events are stored first, then `errors:raw` prompts an evaluation. If that message is lost, the maintenance loop still evaluates error-count rules from Postgres every 30 seconds. The next check can't be the backstop, because an interval may be a day while an error window is a minute. A batch of triggers for one service causes one evaluation.

## 8. Rollups and SLOs

Each 5-minute row stores total, successes, maximum latency and an 18-slot histogram with upper bounds of 10, 25, 50, 75, 100, 150, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 5000, 10000 and 30000 ms, plus overflow.

- Histograms can be added together; percentiles can't. Any range can therefore be computed from the sums.
- Rollup percentiles are estimates within a slot, and the API and dashboard label them so. The 24-hour view uses raw rows and stays exact.
- Numbers of checks, and so uptime, are always exact: rollups count only for days that were verified against the raw checks, and the rest is read raw.
- `uptime = ok / total`. `coverage = covered_seconds / window`, capped at 1 and counted from service creation. No data returns `null`, not 100%.

**Burn-rate alert** for a 99.9% SLO at 30-second checks:

| Tier | Windows | Threshold | Failures needed in the long window |
|---|---|---|---|
| Fast | 1h and 5m, 14.4x | 1.44% | 2 of 120 |
| Slow | 6h and 30m, 6x | 0.6% | 5 of 720 |

Two failed checks in an hour is too weak a signal, so both tiers also need **at least 3 failures**. All burn windows read raw checks, because a 5-minute rollup bucket is nearly empty just after it starts. The API rejects the rule when the service is checked less than once a minute, or when `14.4 x (1 - objective)` reaches 1, since that alert could never fire. The lowest usable objective is about 93.1%.

## 9. Error grouping

On ingest, in one transaction that first takes an advisory lock on service and fingerprint: normalise, fingerprint, find or create the issue, insert the event, update the counts.

**Fingerprint v1** is SHA-256 of three things:

- the error type. A client that sends none gets the one its trace starts with
- the normalised message. URLs, email addresses, UUIDs, quoted values, paths, addresses and every word with a digit become one placeholder, and several in a row count as one. What stays: status and exit codes, a port below 32768, and the name in some fixed messages: `constraint "…"`, `relation "…"` and `column "…"` of Postgres, `(reading '…')`, `(setting '…')` and `Cannot read property '…' of` of V8, and `Cannot find module '…'` or `package` of Node.js. A name with a digit, and the absolute path of a module, are replaced all the same
- the innermost in-app frame as `function@file`, without line numbers and without the receiver. When that is shared code (`lib`, `util`, `common`, `db`, `storage`, `queue` and similar folders, or a function named `assert…`, `ensure…` or `require…`), the next frame counts too

Files are read from the source folder on, without their extension, so builds and folders don't matter. Only V8 traces are read; for others the type and message decide. `algo_version` and the stored `error_type` allow later changes without breaking old groups. The lock stops two parallel first events from creating two issues.

The first design used up to 5 frames, and the message only without frames. It missed the target on held-out pairs, so the owner approved using the message and fewer frames. The price: a changing name without quotes, as in "Dr. Weber is not available", makes an issue for each name. A property, table or module that is chosen at run time, such as `texts[language]`, does the same. The measurements are in the phase 3 report.

**Issues are never deleted,** also when their events are. So messages with changing names that aren't in quotes can make the table grow without limit. The rate limit slows this down but doesn't stop it. Retention for issues isn't designed yet.

A new event on a resolved issue opens it again and marks it regressed, unless the event happened more than 5 minutes before the resolution and only arrived late. An ignored issue stays ignored.

Priority goes from 0 to 100: 40 for a regressed issue, 20 for one first seen in the last 24 hours, and up to 40 for the events of the last hour (`10 * log10(1 + events)`). Issues that aren't open get 0. It uses no model.

## 10. API design

- Stay on `/v1`. Changes add fields and endpoints. Exceptions are listed in the migration document.
- One error shape, `{ error: { code, message, details?, requestId } }`. Alert-rule and not-found responses currently use a different one.
- Validate path IDs as UUIDs and map JSON parse errors to 400 (E3).
- Cursor paging through `limit` and `before`, with the next cursor in a header, so existing array responses keep their shape.

## 11. Rate limits

Redis token bucket. If Redis is down, an in-memory limiter per process takes over. Limits must not depend on `X-Forwarded-For` unless the request came through nginx (`trust proxy` set to exactly one hop).

## 12. Data lifecycle

A maintenance loop in the worker, guarded by a Postgres advisory lock, deletes in batches of 5,000: raw checks after 35 days (kept that long with rollups too, so that going back to an older version stays safe), error events after 30, 5-minute rollups after 35, daily rollups after 400, finished jobs after 7, dead jobs after 30, investigation steps after 90, expired sessions after 7. Incidents, issues and audit records are kept.

A task every minute verifies finished days that have no daily row yet, and the day before each of them. Once an hour it checks the last 3 days again. A day whose raw checks may be partly deleted is never recalculated.

## 13. Alternatives rejected

| Need | Rejected | Why |
|---|---|---|
| Queue | BullMQ | Good, but Redis-backed, so the dual write returns. Already used in the author's other project |
| Queue | Kafka | About 3.3 messages a second at 100 services |
| Locks | Redis locks | Row locks and unique indexes protect the data where it lives |
| Storage | TimescaleDB | Rollups meet the need without a new extension |
| Structure | One merged process | Collector and notifier fail in different ways; the split already works |
