# Research and repository analysis

**Evidence levels.** `CODE`: the source file was read. `DOCS`: README or documentation only. `SEARCH`: a search summary, with the original page not opened. No project was run. Stars were read on 23 December 2026.

## 1. Projects

### HolmesGPT - AI incident investigation
<https://github.com/HolmesGPT/holmesgpt> · Python · Apache-2.0 · read at `78e0863` · `CODE`
- **Solves:** investigating alerts across many observability tools.
- **Loop:** `holmes/core/tool_calling_llm.py` runs a plain loop up to `max_steps` and removes tools on the last step, which forces an answer. No multi-agent framework is needed.
- **Repeat guard:** `holmes/core/safeguards.py` refuses a tool call with the same name and parameters.
- **Context control:** `holmes/core/tools_utils/tool_context_window_limiter.py` caps each tool result and saves the excess to disk. History is compacted near the limit (`docs/reference/context-management.md`).
- **Approvals:** `holmes/utils/approval_tokens.py` signs a token bound to the call ID, tool name and a hash of its arguments. The file says this closes a published forgery advisory.
- **Evals:** `tests/llm/fixtures/test_ask_holmes` has 294 entries. Cases set up a fault, list expected findings and are scored by a model judge (`tests/llm/utils/classifiers.py`).
- **Gap seen:** a text search of its Python and prompt templates found no prompt instruction about untrusted tool output. That is a search result, not proof of absence.
- **Use:** loop shape, repeat guard, result caps, fault-based evals. Not its toolset or disk storage, and not its last-step tool removal.

### Gatus - health checks as code
<https://github.com/TwiN/gatus> · Go · Apache-2.0 · 13.2k stars · `CODE`
- `watchdog/alerting.go`: separate failure and success thresholds. An alert is marked triggered only after the send succeeds.
- `storage/store/sql/sql.go`: hourly totals are updated on each result with `ON CONFLICT DO UPDATE`; triggered alerts survive restarts.
- **Use:** recovery threshold, rollup-on-write. (The part of `sql.go` that merges old rows was summarised, not read line by line.)

### Uptime Kuma - the default self-hosted monitor
<https://github.com/louislam/uptime-kuma> · JavaScript · MIT · 95.9k stars · `CODE`
- `server/uptime-calculator.js`: minute, hour and day buckets, kept for 24 hours, 30 days and without pruning in that file. It stores average, minimum and maximum ping, so percentiles can't be derived.
- **Use:** tiered buckets. Improve on them with a latency histogram.

### Checkmate - team monitoring
<https://github.com/bluewave-labs/Checkmate> · TypeScript · **AGPL-3.0** · 11.2k stars · `CODE` for the queue file
- `server/src/worker/worker.db-queue.ts`: a **database-backed** job queue with batch claims, renewed leases, per-type concurrency, idle backoff up to 5s and a 25s drain on shutdown.
- **Use:** the design idea only. AGPL code must not be copied into Sentinel.

### Keep - alert management
<https://github.com/keephq/keep> · Python · MIT outside `ee/` · `CODE` for the deduplicator
- `keep/api/alert_deduplicator/alert_deduplicator.py`: identity (fingerprint) is separate from content (SHA-256 of the alert without ignored fields).
- **Use:** that distinction, for error grouping. Its workflow engine is far beyond Sentinel's need.

### M-U-Rony/uptime - closest architecture
<https://github.com/M-U-Rony/uptime> · TypeScript · MIT · `CODE`
- `worker.ts`: `XAUTOCLAIM` every 30s for messages idle over 60s. A database error leaves the message pending. There is **no retry cap or dead-letter path**, so a permanently failing message is retried forever.
- `lib/urlGuard.ts`: strong address checks on each redirect, but it resolves DNS once to check and `fetch` resolves again to connect. A rebinding window remains.
- **Use:** both ideas, with both gaps closed.

### pulse-uptime - closest portfolio project
<https://github.com/tarun2000/pulse-uptime> · TypeScript · `DOCS` only; its source was not accessible in this session
- The README describes `FOR UPDATE SKIP LOCKED` scheduling, a transactional outbox, refresh rotation, hourly rollups and 105 tests.
- **Use:** as evidence that these are baseline expectations. No design detail relies on it.

### Sentry - error grouping
<https://blog.sentry.io/how-sentry-decreased-issue-noise-with-ai> · `SEARCH`
- Fingerprint first, then embeddings of stack traces in pgvector for the rest. Reported 30-50% fewer new issues in internal testing.
- **Use:** the two-stage order. The figure is Sentry's and must not be quoted as Sentinel's.

## 2. Technical references

| Topic | Finding | Source |
|---|---|---|
| Stream recovery | `XAUTOCLAIM` raises the delivery count. Redis has no built-in dead-letter queue | [Redis docs](https://redis.io/docs/latest/commands/xautoclaim/) `SEARCH` |
| Combined read and claim | `XREADGROUP ... CLAIM` needs Redis 8.4; Sentinel uses 7 | [Redis blog](https://redis.io/blog/single-shot-reliable-consumers-with-xreadgroup-claim-in-redis-84/) `SEARCH` |
| Burn-rate tiers | 14.4x over 1h with 5m, and 6x over 6h with 30m, for a 99.9% SLO over 30 days | [Google SRE Workbook](https://sre.google/workbook/alerting-on-slos/) `SEARCH` |
| Vector filtering | With a selective filter, exact search over a B-tree is recommended over an approximate index | [pgvector README](https://github.com/pgvector/pgvector) `DOCS` |
| Claude API | No longer used, see ADR-016 | Bundled Claude API reference dated 10 December 2026 `DOCS` |
| Groq API | Tool use, strict schemas, reasoning, errors, limits of the free plan, data retention | console.groq.com/docs, read on 25 December 2026 `DOCS` |

## 3. Conclusions

1. **Reliability basics are expected.** The two closest projects claim or show recovery, SSRF checks and safe scheduling. Sentinel's experiments show it lacks all three.
2. **The peers have gaps worth beating:** no retry cap, a DNS rebinding window, and averages in place of percentiles.
3. **None of the uptime projects read here pairs checks and app errors with an evaluated investigator.** HolmesGPT does the investigation, but over other people's telemetry. This is Sentinel's opening. It is a claim about the projects above, not the whole market.
4. **A simple loop is enough for the agent.** The quality comes from tools, limits and evals.
