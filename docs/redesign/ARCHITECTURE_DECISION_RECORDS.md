# Architecture decision records

Status: ADR-001 and ADR-011 to ADR-015 are **accepted** by the owner and implemented in Phase 0. ADR-002 and ADR-003 are **accepted** with the approval of Phase 1. ADR-004 to ADR-010 are **proposed**.

## ADR-001: Improve the existing system instead of rewriting it
**Context.** The service split, layered API, pure rule functions and unique check key work. The faults are in how messages, sessions and queries are handled.
**Options.** (a) Improve in phases. (b) Rewrite in NestJS or Go. (c) Merge into one process.
**Decision.** (a). Rewriting (b) would spend months to reach the same faults. Merging (c) would let a slow target or channel affect everything.
**Cost.** Old and new code must coexist for one release at a time.

## ADR-002: Postgres jobs for side effects, Redis Streams for telemetry
**Context.** Notifications are lost today (E11). Writing to Postgres and then Redis can half-succeed.
**Options.** (a) Everything on Redis Streams. (b) An outbox table with a relay to Redis. (c) BullMQ. (d) A Postgres job table.
**Decision.** (d) for notifications and AI work, keeping streams for checks. A job commits with the incident that caused it, and retries, scheduling and inspection come from plain SQL. (b) gives the same guarantee with one more process. (c) keeps the double write.
**Cost.** Polling adds up to 1 second when busy and 5 when idle. This is unsuitable beyond a few hundred jobs a second, far above Sentinel's need.
**Changed from the earlier roadmap,** which proposed (b).

## ADR-003: Schedule checks from Postgres
**Options.** (a) Timers in memory. (b) One leader collector chosen by a lock. (c) Claims with `SKIP LOCKED`.
**Decision.** (c). It allows several collectors, survives restarts and removes the overflow in E15. (b) leaves all others idle.
**Cost.** One small update per check. Checks stop while Postgres is down. That is accepted, because rules and alerts need Postgres as well.

## ADR-004: Rollups with histograms, no partitioning yet
**Options.** (a) Raw rows only. (b) Partition `checks`. (c) Rollups. (d) TimescaleDB.
**Decision.** (c). The 30-day query fell from 107 ms to 2.2 ms. Partitioning helps deletion, but deleting a day takes 0.2s.
**Revisit** at about 50M rows, or when cleanup takes over 60 seconds.
**Changed from the earlier roadmap,** which included partitioning.

## ADR-005: One new process for AI
**Options.** (a) Inside the worker. (b) A separate `ai-worker`. (c) A Python service.
**Decision.** (b). It isolates the model key, long calls and failures from alerting. (c) would add a second language and copy the shared types with no gain, because the work is API calls and SQL.
**Cost.** One more container.

## ADR-006: Own the agent loop
**Status.** Superseded by ADR-016. The loop stays our own; the SDK and the provider change.
**Options.** (a) An agent framework. (b) A provider-hosted agent. (c) A loop on the official SDK. (d) Fixed prompt with no tools.
**Decision.** (c). The loop is small, and budgets, evidence IDs and read-only scoping are the core of the feature. (b) moves data and control out of a self-hosted product. (d) must send all data every time, but remains the simplest fallback design if tool use shows no benefit in evals.
**Cost.** Changes in the API must be followed by hand.

## ADR-007: Deterministic baseline before AI
**Decision.** A heuristic report is made for every incident and stored beside the AI report. It is both the fallback and the score to beat.
**Why.** Without it, nobody can tell whether the model adds anything.
**Cost.** Two reports to store and show.

## ADR-008: Start with the strongest model, then test cheaper ones
**Status.** Superseded by ADR-016.
**Options.** (a) Cheapest first. (b) Route each request by difficulty. (c) Opus 5.6 as reference, then compare.
**Decision.** (c). If the strongest model fails, the problem is the tools or data. (b) adds a second decision that also needs evaluation.
**Cost.** About $0.22 a run during tuning, by estimate.

## ADR-009: Fingerprints decide, embeddings suggest
**Options.** (a) Group by embedding. (b) Group by LLM. (c) Fingerprint, with suggested merges.
**Decision.** (c). It is repeatable, free and explainable. A wrong automatic merge hides a bug.
**Cost.** People must review suggestions.

## ADR-010: Full-text runbook search and no vector database
**Decision.** Use Postgres full-text search with service and rule filters. Compare issue embeddings in memory.
**Why.** A team has tens of runbooks, and searches cover one service. pgvector would need a Postgres image change that can corrupt text indexes.
**Revisit** when evals show that search misses relevant runbooks.
**Changed from the earlier roadmap,** which proposed pgvector.

## ADR-011: Rotating sessions in a cookie
**Options.** (a) Keep stateless refresh tokens. (b) Sessions in Redis. (c) Sessions in Postgres. (d) An external identity provider.
**Decision.** (c), with an `HttpOnly` cookie. Tokens are random, so SHA-256 is safe and avoids the bcrypt length limit behind E2. (d) is heavy for one team.
**Cost.** Everyone signs in again once, and HTTPS becomes mandatory.

## ADR-012: Check the address at connect time
**Decision.** An HTTP client that connects only to the address it has checked, repeated for each redirect.
**Why.** Checking the name first and connecting later leaves a gap, as seen in a similar project.
**Cost.** Redirects must be followed by our own code.

## ADR-013: Stay single-tenant
**Decision.** Two roles and one team per installation.
**Why.** Tenants would touch every table and query for users nobody has identified.
**Cost.** Sentinel can't be sold as a shared service without redesign.

## ADR-014: Compose on one host
**Options.** (a) Kubernetes. (b) A managed platform. (c) Docker Compose.
**Decision.** (c). It matches self-hosted users and the measured load.
**Cost.** No high availability. An external heartbeat and tested backups are required.

## ADR-015: Stay on API v1
**Decision.** Add to `/v1`. Version 2 would be needed only for a change that breaks the SDK contract, and none is planned.
**Cost.** A few documented behaviour changes for dashboard clients.

## ADR-016: A free model provider and small investigations
Supersedes ADR-006 and ADR-008.

**Context.** The project uses only free services, so the paid Claude API is ruled out. An installation may have no key at all.
**Options.** (a) Groq's free plan. (b) A model that runs on the operator's server. (c) No model, only the heuristic report.
**Decision.** (a), off by default, with (c) as the state every installation starts in. (b) needs far more memory than a small server has.
- Groq's HTTP API is called with `fetch`, without a package. One interface has two implementations: Groq, and a scripted fake for tests.
- The model is a setting, by default `openai/gpt-oss-120b`. It supports tools and strict schemas, but Groq doesn't allow both in one request. So tools are used first, and the report is written in a last request of its own.
- The free plan allows 10 requests and 8,000 tokens a minute, and 100 requests and 200,000 tokens a day. Requests and tokens replace dollars as the budget. They are counted in Postgres, so a restart or a second worker can't exceed them.
- Investigations are small. Code collects a compact bundle of evidence, the model may ask for more in two rounds, and a run ends at 20,000 tokens or 6 minutes.

**Why the loop stays our own.** Limits, evidence IDs and read-only access are the core of the feature.
**Cost.** About 10 to 13 investigations a day, limited by tokens. A weaker model than planned, whose accuracy is unknown until task 4.9. Changes in Groq's API or free plan have to be followed by hand. Redacted incident data leaves the installation when AI is turned on.
**Revisit** when evals show that the model doesn't beat the heuristic, or when the free plan changes.

## Review conflicts and how they were settled

Three independent reviews (backend and data, security and operations, AI) covered a draft of this design. Their 40 findings led to these main outcomes:

| Topic | Draft | Finding | Outcome |
|---|---|---|---|
| Postgres outage | "Streams buffer 8 hours" | False: checks are claimed from Postgres | Corrected. Running from a cached list was rejected as complexity without alerts |
| Schedule after downtime | `GREATEST(..., now())` | Causes two checks about a second apart | New formula, tested on Postgres |
| Disabling a rule | Lock not specified | Could leave an incident open forever | Every rule change takes the service lock |
| Refresh grace period | New token for parallel tabs | Lets a thief start a second chain | Access token only |
| Final agent turn | Remove tools | Rejected by the chosen model | Same tools, `tool_choice: none` |
| AI release gate | 15 points on 30 scenarios | Not statistically meaningful | Preview at 30, claim only at about 120 |
| Heuristic | Five rules | Couldn't name four causes, so too easy to beat | Eight rules covering every category |
| Vector storage | pgvector | Not needed at this size | Removed |
| Self-monitoring | Ping if the worker is healthy | Misses a dead notifier or collector | Ping depends on fresh checks and deliveries |
| Tracing | Phase 2 | Called excessive for one host | **Kept**, because a check crosses three processes and two queues, but in an advanced phase and optional |
| Private targets | On/off setting | CIDR list is safer | CIDR list, with a one-release grace for upgrades |
| MCP server | Phase 5 item | Tokens and scope undefined | Deferred until designed |
