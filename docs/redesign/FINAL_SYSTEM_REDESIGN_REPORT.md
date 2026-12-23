# Sentinel redesign: final report

**Status:** proposal for review, 23 December 2026. No application code, schema, configuration or dependency in the repository was changed.

## Recommendation

Keep the current architecture and fix how it handles failure. Then add SLOs, error grouping and one serious AI feature: an investigator that cites its evidence and is scored against a simple rule-based baseline.

Approve **phase 0** first. It fixes wrong uptime figures and several ways to get in without permission.

## What is wrong today

| Finding | Evidence |
|---|---|
| Uptime is wrong: reported 100% when the truth was 17.37% | E5 |
| A login token can be forged with the secret published in the repository, which the production setup also uses | E1, E16 |
| Alerts are lost when Slack fails: 46 of 46 were never retried | E11 |
| Checks are lost on a crash or database error | E7, E9 |
| Several workers open duplicate incidents: 6 of 40 services | E10 |
| A very long interval sends thousands of requests to the target | E15 |
| Worker, collector and notifier failure paths have no tests | Baseline section 4 |

**Missing:** SLOs, issue grouping, retention, metrics, roles, backups, AI.

## What it should become

A self-hosted reliability platform for one small team. It reports correct figures, never loses an alert silently, and explains incidents with evidence that can be checked.

## Most valuable additions

**Backend**
1. One transaction for check, incident and alert job, so none can exist without the others.
2. Stream recovery with a retry cap and dead-letters.
3. Database scheduling that allows several collectors.
4. Leased job queue with backoff.
5. Mergeable latency histograms, SLOs and burn-rate alerts.

**AI**
1. Incident investigator with read-only tools, checked citations and permission to say "not enough evidence".
2. An eval suite built on faults caused on purpose, with an honest baseline.
3. Later: reviewed postmortem drafts and suggested issue merges.

## Changes that are actually necessary

| Necessary | Optional |
|---|---|
| Transactional ingestion, stream recovery, job table, database scheduling, session table, guarded HTTP client, standalone production setup | `ai-worker`, rollups, tracing, everything in phase 5 |

Only one process is added, `ai-worker`, and one shared library.

## Order

| Phase | Result | Class |
|---|---|---|
| 0 | Correct figures, safe to expose | Essential |
| 1 | Nothing lost, repeated or silent | Essential |
| 2 | SLOs and tracing | Advanced |
| 3 | Errors become issues | Advanced |
| 4 | Investigator and evals | Advanced |
| 5 | Independent extras | Optional |

With limited time, do 0, 1, 3 and 4. The very first task is to **make the deploy workflow manual**, because adding a server today would put the known secrets online.

## Do not build

Kafka, Kubernetes, more microservices, multi-tenancy, automatic fixes, a chatbot, natural-language rules, LLM severity scores, an agent framework, fine-tuning. Not yet: partitioning, pgvector, multi-region checks.

## Biggest risks

1. **Too much scope.** Each phase must ship alone.
2. **The AI may not beat simple rules.** Then the rules ship, and that result is still worth reporting.
3. **Alerts lost while switching queues.** One release reads both.
4. **Convincing but wrong reports.** Evidence is shown, confidence is capped, and errors are measured.

## What makes it impressive

Proof, not feature count:
- 100 random worker kills with no lost or repeated check.
- A 10-minute Slack outage with every alert delivered.
- An AI accuracy figure with its sample size, interval and baseline.
- A restore that has been rehearsed.

None of these has been achieved yet. They are the tests the work must pass.

## What changed since the earlier roadmap

- Partitioning, pgvector and a separate outbox relay were dropped. Measurements and review didn't support them.
- **The cost estimate rose** from $0.16 to about $0.22 an investigation, or $0.48 without caching. The old figure ignored that each turn resends the conversation. The new one is still a calculation.
- The AI release gate is stricter: about 120 scenarios before claiming it beats the baseline.

## Limits of this work

- Docker builds, real Slack, TLS and a live server were not tested.
- No model was called, so AI quality, cost and speed are estimates.
- Some sources could be read only as search summaries, and one similar project only through its README. Each is marked.
- Performance figures are single runs on one machine.

## Final checks

| # | Check | Result |
|---|---|---|
| 1 | Every feature has a purpose | Matrix and vision |
| 2 | Design matches the real architecture | Code read and run; reviewed independently |
| 3 | Research claims have sources and evidence levels | Yes |
| 4 | No duplicate or conflicting features | Conflicts listed in the ADRs |
| 5 | Service boundaries and flows | Reviewed |
| 6 | Database and API agree | Schema run; API fields compared by hand |
| 7 | AI has evals and fallbacks | All five capabilities |
| 8 | Roadmap respects dependencies | Task table |
| 9 | Migration covered | Own document; three services untested |
| 10 | Decisions have reasons | 15 ADRs |

## Decisions needed

1. Approve, change or reject phase 0.
2. Answer Q1 (host and domain), Q2 (is anything running today?), Q3 (private targets) and Q5 (licence; the repository has none) in the [requirements](NEXT_GENERATION_TRD.md).
3. Q4 (AI budget and data retention) can wait until phase 4.

## Reading order

This report → [Baseline](PROJECT_BASELINE.md) → [Roadmap](IMPLEMENTATION_ROADMAP.md) → [Architecture](TARGET_SYSTEM_ARCHITECTURE.md) → [Decisions](ARCHITECTURE_DECISION_RECORDS.md). The other documents are reference.
