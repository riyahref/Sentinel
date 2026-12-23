# Feature evaluation matrix

**A** adopt · **B** adapt · **C** reject. Phases are defined in [IMPLEMENTATION_ROADMAP.md](IMPLEMENTATION_ROADMAP.md). Evidence numbers refer to [PROJECT_BASELINE.md](PROJECT_BASELINE.md).

## 1. Comparison

✓ present · ◐ partial · ✗ absent · ? not checked. (D) means documentation only.

| Capability | Sentinel today | Gatus | Uptime Kuma | Checkmate | M-U-Rony | pulse (D) | HolmesGPT |
|---|---|---|---|---|---|---|---|
| HTTP checks | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a |
| App error ingestion | ✓ | ? | ? | ? | ✗ (D) | ✗ (D) | n/a |
| Crash recovery for queued work | ✗ | ? | ? | ✓ | ✓ | ✓ | n/a |
| Retry cap and dead-letter | ✗ | ? | ? | ? | ✗ | ? | n/a |
| Uptime rollups | ✗ | ✓ | ✓ | ✓ | ? | ✓ | n/a |
| Percentiles from rollups | ✗ | ✗ | ✗ | ? | ? | ? | n/a |
| SSRF guard | ✗ | ? | ? | ? | ◐ | ✓ | n/a |
| Failure and recovery thresholds | ◐ | ✓ | ? | ? | ? | ✓ | n/a |
| SLO burn-rate alerts | ✗ | ? | ? | ? | ? | ? | n/a |
| AI investigation | ✗ | ? | ? | ? | ✗ (D) | ✗ (D) | ✓ |
| Fault-based AI evals | ✗ | ? | ? | ? | ✗ (D) | ✗ (D) | ✓ |

## 2. Decisions

| Feature | Seen in | Class | Phase | Reason |
|---|---|---|---|---|
| Correct uptime over the full window | Gatus, Kuma | **A** | 0 | E5: current numbers are wrong |
| Interval and rule-config validation | - | **A** | 0 | E6, E15 |
| Session table with rotation | pulse | **A** | 0 | E2 |
| Admin and viewer roles | - | **A** | 0 | A public demo needs read-only access |
| SSRF guard | M-U-Rony | **B** | 0 | Check the address at connect time to close the rebinding gap; allow private targets by config, since self-hosters need them |
| Stream recovery and dead-letter | M-U-Rony | **B** | 1 | E7, E9; add a retry cap |
| Postgres job queue | Checkmate | **B** | 1 | E11; commits side effects with the incident. Design idea only (AGPL) |
| `SKIP LOCKED` check scheduling | pulse | **A** | 1 | E14 |
| Recovery threshold | Gatus | **A** | 1 | Stops flapping |
| Incident timeline and acknowledgement | - | **A** | 1 | Needed by people, and later by the investigator |
| API key rotation and scopes | - | **A** | 1 | A leaked key can't be replaced today |
| 5-minute rollups with histogram | Gatus, Kuma | **B** | 2 | 107 ms to 2.2 ms; a histogram keeps percentiles possible |
| SLOs and burn-rate alerts | SRE Workbook | **B** | 2 | Needs a minimum failure count at low check volume |
| Metrics (1) and tracing (2) | - | **A** | 1, 2 | Faults such as E7 are invisible today |
| Error fingerprint grouping | Keep, Sentry | **B** | 3 | Errors are an unusable flat list at volume |
| Deploy events | - | **A** | 4 | Key evidence for "what changed?" |
| Investigation agent | HolmesGPT | **B** | 4 | Read-only, limited to Sentinel's own data |
| Runbook retrieval | HolmesGPT | **B** | 4 | Full-text search first |
| Fault-based evals | HolmesGPT | **B** | 4 | Recorded fixtures, so runs are cheap and repeatable |
| Semantic merge suggestions | Sentry | **B** | 5 | Suggest and approve; never merge silently |
| Postmortem draft | - | **B** | 5 | Person edits and publishes |
| MCP server | - | **B** | 5 | Reuses the investigator's tools; deferred until tokens are designed |
| Email and signed webhooks | Checkmate, pulse | **A** | 5 | Two channels cover most needs |
| Public status page | many | **A** | 5 | Useful, low risk, not distinctive |
| Table partitioning | - | **C** for now | - | Deleting a day takes 0.2s. Revisit at about 50M rows or a cleanup over 60s |
| Multi-region checks | M-U-Rony | **C** for now | - | Needs hosts in several places; two consumers on one host prove nothing |
| pgvector | Sentry | **C** for now | - | In-memory comparison within one service is enough, and it avoids a risky database image change |
| AI or automatic rule tuning | - | **C** for now | - | Useful only after months of incident history |
| Multi-tenancy, billing | pulse | **C** | - | Contradicts the self-hosted, single-team purpose |
| Kafka, Kubernetes, service mesh | - | **C** | - | 100 services at 30s is about 3.3 messages a second |
| Redis distributed locks | - | **C** | - | Postgres row locks and constraints already protect the data |
| Response caching | - | **C** for now | - | Rollup reads take about 2 ms |
| ORM migration | pulse | **C** | - | Parameterised SQL works and suits `SKIP LOCKED` |
| Chatbot over the dashboard | - | **C** | - | No user problem identified |
| Natural-language alert rules | - | **C** | - | A form with four rule types is faster and exact |
| LLM severity scoring | - | **C** | - | Count, recency and regression are deterministic |
| Automatic remediation | HolmesGPT | **C** | - | Sentinel has no access to targets, and the risk outweighs the value |
| Agent framework, multi-agent design | - | **C** | - | HolmesGPT shows one loop is enough |
| Model fine-tuning | - | **C** | - | No dataset exists |
