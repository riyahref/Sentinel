> **Superseded** by [redesign/FINAL_SYSTEM_REDESIGN_REPORT.md](redesign/FINAL_SYSTEM_REDESIGN_REPORT.md). Kept as history. Its AI cost estimate was too low.

# Sentinel roadmap

Status: proposal, December 2026. Based on reading this codebase and comparing it with similar open-source projects.

## Direction

> Sentinel is a self-hosted reliability platform. It checks services, groups their errors, tracks SLOs, and investigates incidents with a read-only AI agent that cites its evidence and is scored by an eval suite.

A plain uptime monitor is a crowded idea. What can make Sentinel stand out is data it already holds together: **uptime checks, application errors, alert rules and incidents**. That is the evidence an investigation needs.

## What similar projects do

| Project | Stars | Worth learning from | Consequence for Sentinel |
|---|---|---|---|
| [Uptime Kuma](https://github.com/louislam/uptime-kuma) | 95.9k | The default self-hosted monitor | Don't compete on number of monitor types |
| [Gatus](https://github.com/TwiN/gatus) | 13.2k | Separate failure and success thresholds (3 and 2 by default), maintenance windows, `/metrics` | Add recovery thresholds; today one good check resolves an incident |
| [Checkmate](https://github.com/bluewave-labs/Checkmate) | 11.2k | Worker nodes sharing check load, status pages, 14 notification channels | Make the collector scale out; add 2 channels, not 14 |
| [HolmesGPT](https://github.com/HolmesGPT/holmesgpt) | not checked | Agent loop over data-source tools, runbooks, output budgets per tool | Model for the investigation agent |
| [Keep](https://github.com/keephq/keep) | not checked | Alert deduplication, correlation, workflows | Group related alerts into one incident |
| [pulse-uptime](https://github.com/tarun2000/pulse-uptime) | 0 | `SKIP LOCKED` scheduling, transactional outbox, SSRF guard, hourly rollups, live demo | Closest portfolio-style project, and ahead of Sentinel on reliability today |
| [M-U-Rony/uptime](https://github.com/M-U-Rony/uptime) | 0 | `XAUTOCLAIM`, capped streams, SSRF guard, regional workers | Same Redis Streams design with the gaps closed |

The last two matter most. Strong student projects already have the reliability basics, so milestones 1 and 2 bring Sentinel level. Milestones 3 to 5 are what set it apart.

`job-board-` already shows BullMQ, Redis rate limiting, role-based access and schema-validated LLM output. Sentinel should show different skills: stream processing, time-series data, SLOs, tracing, agents and evals.

## Milestones

Size is relative effort: S, M or L. Each milestone should end in a working, demoable state.

### 0. Correct and deployable (S)

- [ ] Compute uptime and percentiles in SQL over the whole window. Row limits of 500/1000/2000 currently make "24h" about 4 hours at a 30s interval.
- [ ] Remove JWT secrets from `docker-compose.yml`, where they override `.env.production`. Refuse to start in production with missing or default secrets or admin password.
- [ ] Stop publishing Postgres and Redis ports in production; use a real database password.
- [ ] Point nginx at dashboard port 3001 and pass `SLACK_WEBHOOK_URL` to the notifier.
- [ ] Service edit and delete; alert-rule screen in the dashboard.
- [ ] Deploy a live demo. Set the `VPS_*` secrets, or switch host.

**Done when:** a stranger can open a URL, log in to a demo account and see correct numbers.

### 1. Reliable pipeline and security (L)

| Problem in the code today | Concept to implement |
|---|---|
| Messages held by a crashed worker are never retried | `XAUTOCLAIM`, a retry cap and a dead-letter stream |
| Processing errors are acknowledged and dropped | Separate transient errors (retry) from poison messages (dead-letter) |
| Incident insert and notification publish can half-succeed | Transactional outbox |
| Two workers can open the same incident | Partial unique index on open incidents, plus `ON CONFLICT` |
| Failed Slack sends are logged and lost | Retry with exponential backoff and jitter; a delivery table with idempotency keys |
| Two collectors would check everything twice | Claim due services with `FOR UPDATE SKIP LOCKED` |
| Streams grow forever | `MAXLEN ~` |
| Service URLs can target internal addresses | SSRF guard: block private and metadata IPs, re-check on redirects and at connection time |
| No login limit, no refresh rotation, open WebSocket | Redis rate limiter, rotation with reuse detection, JWT on the Socket.IO handshake |
| Alert-rule config accepts anything | Zod discriminated union per rule type |
| Every migration re-runs on each start | Migration history table and an advisory lock |

**Done when:** an integration test kills a worker mid-message and proves that no check is lost and no incident is duplicated.

Delivery to Slack is at-least-once with deduplication. Don't call it "exactly once": a crash between sending and recording can still repeat a message.

### 2. Time-series data at scale (M)

- [ ] Partition `checks` by time; drop old partitions instead of deleting rows.
- [ ] Hourly rollups storing counts and latency **histogram buckets**. Percentiles can't be averaged, so stored p95 values would give wrong answers over longer ranges.
- [ ] Replace the per-service queries in `listServices` (at least 4 per service) with one query.
- [ ] Cursor pagination for checks, errors and incidents.
- [ ] k6 load test, with `EXPLAIN ANALYZE` before and after.

**Done when:** the README has a before/after table measured on a stated machine and dataset.

### 3. SLOs and observability (M)

- [ ] SLO per service (for example 99.9% over 30 days) with error budget remaining.
- [ ] Multi-window burn-rate alerts. Common tiers for a 99.9% SLO are 14.4x over 1h with a 5m window, and 6x over 6h with a 30m window. With 30s checks the 5m window holds only 10 samples, so require a minimum number of failures.
- [ ] OpenTelemetry trace from collector to Redis to worker to notifier, carrying trace context in the stream message.
- [ ] Prometheus `/metrics`: consumer lag, pending messages, check delay, notification failures.
- [ ] Graceful shutdown that finishes in-flight work, and a readiness endpoint separate from liveness.

**Done when:** one trace shows a failed check becoming a Slack message.

### 4. AI error grouping and search (M)

Raw errors are currently a flat list. Turn them into issues in two stages:

1. **Fingerprint first.** Normalise the stack trace (strip IDs, numbers and line noise), then hash it. This is cheap, repeatable and handles most events.
2. **Embeddings only for new fingerprints.** Search `pgvector` for a close existing issue and merge above a tuned threshold.

Sentry [describes the same approach](https://blog.sentry.io/how-sentry-decreased-issue-noise-with-ai) with pgvector and an HNSW index, and reports 30-50% fewer new issues in internal testing.

- [ ] `issues` table with first seen, last seen, count and status; regression detection when a resolved issue returns.
- [ ] A small local embedding model, so grouping has no API cost.
- [ ] Label about 200 error pairs and choose the threshold from measured precision and recall. Favour precision, because a wrong merge hides a real bug.
- [ ] If embedding fails, keep the fingerprint result. Ingestion must never depend on AI.

### 5. AI incident investigator (L) - the headline feature

When an incident opens, a background job investigates and attaches a report.

**Read-only tools:** `get_check_history`, `get_error_issues`, `get_recent_deploys`, `get_related_incidents`, `search_runbooks`, `get_similar_past_incidents`.

**New data it needs:**
- `POST /v1/deploys`, called from CI, because "what changed?" is often the most useful question.
- Runbooks in Markdown, chunked and embedded for retrieval, combining keyword and vector search.

**Output**, validated against a schema: summary, likely causes with confidence, evidence IDs for each claim, suggested next steps, and what is unknown.

**Guardrails**
- Evidence IDs are checked against data the tools really returned; unsupported claims are rejected.
- Error messages and stack traces are untrusted input and may contain prompt injection. Tools are read-only and limited to the incident's service and its declared dependencies.
- Secrets and personal data are redacted before leaving the server.
- Limits on tool calls, tokens and time per incident, plus a daily spend cap.
- Alerts go out immediately. The AI report follows as an update and can never delay or block an alert.
- Store prompt version, model, tokens, cost, latency and user feedback for each run.

**Evals, which make it credible**
- Build a small demo app with switchable faults: slow database, bad deploy, expired dependency key, memory leak, upstream outage.
- Each injected fault has a known cause, giving free ground truth. Start with 30 scenarios, including some where the right answer is "not enough evidence".
- Track root-cause accuracy, unsupported-claim rate, cost and latency. Run a small set in CI when prompts change.

**Model choice.** Write the tool loop directly on the Claude Messages API, behind a small provider interface. A hosted agent service would be less code, but this keeps Sentinel self-hosted and shows the loop itself. Start with Claude Opus 5.6 as the quality baseline, then let the evals decide whether a cheaper model is good enough. Illustrative cost for 30k input and 2k output tokens in total:

| Model | Price per 1M (in / out) | Per investigation |
|---|---|---|
| Claude Opus 5.6 | $4 / $20 | about $0.16 |
| Claude Haiku 5.5 | $0.10 / $0.50 | about $0.004 |

Opus 5.6 requires 30-day data retention at the provider. Make AI features opt-in and document what is sent.

### 6. Finishing touches (S each, choose by interest)

- [ ] MCP server exposing the same read-only tools, so a coding assistant can ask "why is checkout down?"
- [ ] Draft postmortem from the incident timeline, edited and approved by a person.
- [ ] Public status page, cached in Redis.
- [ ] Email and signed-webhook channels.
- [ ] Publish the SDK to npm with batching, retry and a flush on shutdown.
- [ ] A second collector region; mark a service down only when both agree.

## Deliberately left out

- **Kafka and Kubernetes:** Redis Streams and Compose suit this scale. Being able to explain why is the stronger interview answer.
- **More microservices:** four processes already separate the real concerns.
- **AI that restarts or changes systems:** high risk, hard to test, and not needed to show value.
- **A generic chatbot, or fine-tuning:** neither solves a problem Sentinel's users have.
- **Billing and multi-tenancy:** a lot of work that teaches less than milestones 1 to 5.

## Resume bullets to earn

Fill in the brackets only with numbers you measured.

- Built a fault-tolerant monitoring pipeline on Redis Streams and Postgres with consumer recovery, dead-lettering and a transactional outbox; [0] lost checks across [N] injected worker crashes.
- Cut dashboard query p95 from [X] ms to [Y] ms on [N]M checks using time partitioning and histogram rollups.
- Implemented SLO burn-rate alerting and end-to-end OpenTelemetry tracing across four services.
- Grouped errors with fingerprints and pgvector embeddings, reducing [N] events to [M] issues at [P]% precision.
- Built an evidence-citing LLM incident investigator with [A]% root-cause accuracy on [N] fault-injection scenarios, at $[C] per incident.

## Order, and where to stop

Work in order: 0, 1, 2, 3, 4, 5. If time is short, do **0, 1, 4 and 5**; that gives one strong backend story and one strong AI story. Don't start 5 before 1, because an investigator is only as good as the data under it.

## Research notes

- Star counts are from the GitHub API on 23 December 2026. Features come from project READMEs, not from running the software.
- HolmesGPT and Keep were found through web search. The Sentry figure and burn-rate tiers come from search summaries, since the original pages were blocked in the research environment. Check the [Google SRE Workbook](https://sre.google/workbook/alerting-on-slos/) before implementing the tiers.
