# GenAI system design

## 1. Ground rules

1. No model call sits between a failure and its alert.
2. Every AI feature has a deterministic fallback that already ran.
3. The model reads through narrow tools and proposes. It has no write tool.
4. A feature ships enabled only after passing its eval gate.
5. Model calls are off by default, for the installation (`AI_ENABLED`) and for each service (`ai_enabled`). The heuristic report works either way.

## 2. Capability decisions

| Capability | Decision | Phase |
|---|---|---|
| G1 Incident investigation | Build; agent with read-only tools | 4 |
| G2 Runbook retrieval | Build; full-text first, embeddings only if evals show a gain | 4 |
| G3 Semantic merge suggestions | Build; embeddings and human approval | 5 |
| G4 Postmortem draft | Build; single call and human approval | 5 |
| G5 MCP server | Build; reuses G1 tools, no model inside | 5 |
| Issue priority | Deterministic code, not AI | 3 |
| Chatbot, natural-language rules, auto-remediation | Rejected; see the matrix | - |

## 3. Capability specifications

### G1. Incident investigation

| | |
|---|---|
| **Problem** | An alert says what failed. Someone still has to compare checks, errors, deploys and runbooks to learn why |
| **Trigger** | 60s after an incident opens, if still open; or a button. One active run per incident, one automatic run per service every 30 minutes |
| **Input** | Incident, rule and heuristic findings. Everything else comes through tools |
| **Workflow** | Section 4 |
| **Model does** | Chooses which evidence to read, weighs explanations, writes the report |
| **Code does** | Gating, budgets, scoping, redaction, queries, evidence IDs, validation, storage, heuristic report |
| **Tools** | Section 5 |
| **Output** | Section 6. Shown on the incident; a short update goes to Slack only when confidence is medium or high |
| **Failure** | Timeout, refusal, bad output, no budget or provider outage: the heuristic report, already saved, is shown and labelled as such |
| **Metrics** | Category accuracy against the baseline, unsupported-claim rate, abstention accuracy, cost, time, operator feedback |

### G2. Runbook retrieval

| | |
|---|---|
| **Problem** | Runbooks exist but nobody finds them during an incident |
| **Trigger** | Investigator tool call; also a plain dashboard search |
| **Input** | Query text, service, rule type |
| **Workflow** | Filter by linked service or rule type, rank with Postgres full-text search, return the best 3 sections |
| **Model does** | Writes the query and judges relevance |
| **Code does** | Storage, sectioning, ranking, limits |
| **Tools** | Postgres |
| **Output** | Section text with a citable ID and version |
| **Failure** | No match returns an empty result, which the report must state |
| **Metrics** | Recall@3 on 30 labelled queries. With 30 queries, 10 points is only 3 queries, so grow the set to 100 before deciding on embeddings |

### G3. Semantic merge suggestions

| | |
|---|---|
| **Problem** | One bug can produce several fingerprints, for example after a refactor |
| **Trigger** | A new fingerprint is created |
| **Input** | Normalised error text and frames, same service only |
| **Workflow** | Embed locally, exact cosine search within the service, create a suggestion above the threshold |
| **Model does** | A small local embedding model only. No LLM |
| **Code does** | Normalising, search, threshold, merge, undo |
| **Tools** | None external; vectors live in Postgres arrays |
| **Output** | "These look like the same issue", with accept, reject and undo |
| **Failure** | Fingerprint grouping is unaffected |
| **Metrics** | Precision of at least 95% measured on at least 200 **suggested** merges before release; then the acceptance rate |

### G4. Postmortem draft

| | |
|---|---|
| **Problem** | Postmortems are skipped because assembling the timeline is tedious |
| **Trigger** | Operator action on a resolved incident |
| **Input** | Timeline, confirmed cause, investigation report |
| **Workflow** | Code builds the timeline table; one model call writes the narrative; a person edits and publishes |
| **Model does** | Summary, impact and lesson wording |
| **Code does** | All times, durations and counts |
| **Tools** | None |
| **Output** | Markdown draft marked "AI draft, not reviewed" |
| **Failure** | Template with the timeline filled in |
| **Metrics** | Share published; amount edited; zero wrong figures in 20 sampled drafts |

### G5. MCP server

Deferred until its access is designed: it needs long-lived, revocable personal tokens and a rule for which services a token may read.

| | |
|---|---|
| **Problem** | Developers want incident context inside their coding assistant |
| **Trigger** | Call from an MCP client |
| **Input** | Tool arguments and a viewer token |
| **Workflow** | Authenticate, authorise, run the same read-only tool code |
| **Model does** | Nothing in Sentinel; the client brings its own |
| **Code does** | Everything |
| **Tools** | The section 5 tools |
| **Output** | Structured results |
| **Failure** | Standard error; rate limited |
| **Metrics** | Use, errors, latency |

## 4. Orchestration

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> skipped: resolved, disabled or cooling down
  queued --> running: budget reserved
  queued --> fallback: no budget
  running --> fallback: refusal, timeout, invalid output
  running --> completed: report validated
  running --> queued: transient error, attempts left
  running --> failed: internal error
  completed --> [*]
  fallback --> [*]
  skipped --> [*]
  failed --> [*]
```

A plain loop on the Claude Messages API through the official TypeScript SDK (ADR-006).

| Limit | Default |
|---|---|
| Model turns | 8. The last uses `tool_choice: none` with the **same** tool list, which forces a report |
| Tool calls | 12 |
| One tool result | 2,000 tokens; the result says when it was shortened and how to narrow the query |
| Output per turn | 8,000 tokens, thinking included |
| Wall time | 300s, with 60s kept back for the final turn |
| Cost per investigation | $0.75 hard stop, with $0.30 kept back for the final turn |
| Cost per day | $5.00, configurable |
| Concurrency | 2 |

**Budget.** Each run adds a row to `ai_spend` that reserves the full limit. It is refused when the day's total would pass the cap, under an advisory lock. Actual cost is written after **every** turn, so a crash can't hide money already spent. When the run ends or its job dies, the row is settled.

**Always leave room for the answer.** When only the final-turn reserve of time or money remains, the loop goes straight to the final turn. Without this, a run could pay for research and stop before writing a report.

**Conversation rules.** System prompt, tools and output schema stay identical on every turn, and assistant messages are sent back unchanged. HolmesGPT removes tools on its last step, but on Claude Opus 5.6 the thinking blocks are tied to the tool list, so changing it would fail the request. Forcing a tool is also rejected on this model.

**Repeat guard.** The same tool with the same arguments returns a short notice instead of running again.

**Restart.** A run lost to a crash starts again from the beginning, once. Steps are stored per attempt. If the job dies, the same transaction marks the investigation failed, so a new one can start. Resuming half-finished conversations is not worth the complexity at this cost.

## 5. Tools

All are read-only. They use their own connection with a role that can `SELECT` only the tables below, never `users`, `sessions` or keys. Results are written through a second connection. Tool queries have a 2s statement timeout.

| Tool | Returns |
|---|---|
| `get_check_history` | 5-minute buckets and the latest 20 checks, with error codes. It aggregates raw checks when phase 2 isn't installed |
| `get_issues` | Issues in a window: new, regressed or most frequent |
| `get_issue_detail` | One issue with one redacted sample event |
| `get_deploys` | Deploys in a window |
| `get_related_incidents` | Overlapping incidents on dependencies; past incidents for the rule with confirmed causes |
| `search_runbooks` | Up to 3 runbook sections |

- `serviceId` must be the incident's service or a direct dependency. Code enforces this, not the prompt.
- Every tool result and every item in it gets a run-local evidence ID, such as `E7`. An empty result gets one too, so "no deploys in this window" can be cited.
- Cited evidence is saved with the report as a short redacted copy plus its record ID. Raw checks are deleted after 14 days, and the report must still make sense.
- Results state the time range and whether data was missing, so an empty result isn't read as "healthy".

## 6. Report

```ts
{
  category: "bad_deploy" | "dependency_outage" | "database" | "resource_exhaustion"
          | "config_or_credentials" | "network_or_dns"
          | "application_bug" | "insufficient_evidence",
  categoryEvidence: string[],
  summary: string,
  confidence: "low" | "medium" | "high",
  claims: { text: string, evidence: string[] }[],
  alternatives: { category: string, whyLessLikely: string }[],
  nextSteps: { text: string, runbookEvidence: string | null }[],
  missingEvidence: string[]
}
```

**Checks after the model answers**
1. `stop_reason` is `end_turn`. Handle `refusal`, `max_tokens` and `schema_enforcement_failed` separately, before parsing.
2. The Zod schema passes, including lengths the API schema can't express.
3. Every evidence ID was returned in this run. Claims with none, or with an unknown one, are removed.
4. If no claim remains, or `categoryEvidence` is empty or invalid, the result becomes `insufficient_evidence` and the summary is replaced.
5. `resource_exhaustion` needs an error text that says so, such as `ENOSPC` or out of memory. Sentinel has no host metrics.
6. Slack text is built from validated claims, not from the free-text summary.
7. High confidence needs at least two kinds of evidence. Otherwise it is lowered to medium.

There is no `traffic_spike` category. The SDK reports errors only, so Sentinel can't see traffic.

These checks prove a citation is **real**, not that it **supports** the claim. That second question is measured by evals and human review, and the interface shows evidence beside each claim.

## 7. Heuristic baseline

Runs for **every** incident, before any AI setting or budget is checked, and is stored separately as `heuristic_report`. Specific evidence is tried before timing:

1. Most failing checks have a DNS or TLS code → `network_or_dns`
2. New errors match database driver messages → `database`
3. New errors mention disk full or out of memory → `resource_exhaustion`
4. New errors or checks show 401, 403 or an authentication failure → `config_or_credentials`
5. A dependency's incident opened within 30 minutes before onset → `dependency_outage`
6. A deploy within 30 minutes before onset → `bad_deploy`
7. A new or regressed issue within 10 minutes of onset → `application_bug`
8. Otherwise `insufficient_evidence`

It covers every category on purpose. A baseline that could never name some causes would hand the agent easy points.

It is the fallback **and** the score to beat. If the agent can't clearly beat these rules, the agent doesn't ship.

## 8. Prompt injection and data protection

Error messages, routes, deploy summaries and runbooks can all contain hostile text.

| Control | Effect |
|---|---|
| Read-only, service-scoped tools | A successful injection can't change anything or reach other services |
| External text appears only inside tool results, marked as data | Lowers the chance it is followed |
| Output shown as plain text; no links or images rendered | Blocks data leaking through URLs |
| Slack text escaped, mentions disabled | Blocks `@channel` abuse and fake links |
| Fixed set of tools with no web access | The model has no way to send data elsewhere |
| Injection cases in the eval suite | Measures what remains |

**What remains:** injected text could still push the report to a wrong conclusion. That is why reports are advisory.

**Redaction before sending:** authorization headers, tokens, keys, passwords in URLs, emails, IP addresses and long digit strings. Pattern matching will miss some cases, so documentation must list exactly what is sent. Claude Opus 5.6 requires 30-day data retention at the provider, which operators must be told before enabling it.

## 9. Models and cost

Start with **Claude Opus 5.6** at `medium` effort as the quality reference. Then run the same evals on Sonnet 5.6 and Haiku 5.5, and choose the cheapest that passes the gate. There is no per-request model router: one task and one model keep caching and evals simple.

Estimate for a typical run of 8 turns, a 3,000-token prefix, 2,500 tokens added per turn and 5,000 output tokens. That sends 94,000 input tokens in total, because each turn resends the conversation:

| Model | Price per 1M in / out | No caching | With caching |
|---|---|---|---|
| Claude Opus 5.6 | $4 / $20 | $0.48 | **about $0.22** |
| Claude Sonnet 5.6 | $2 / $10 | $0.24 | about $0.11 |
| Claude Haiku 5.5 | $0.10 / $0.50 | about $0.01 | not estimated |

These are calculations, not measurements. They replace the lower figure ($0.16) in the earlier roadmap, which ignored resent context. At the default budget, $5 a day covers about 22 cached Opus runs. The reservation of $0.75 per run is conservative on purpose. The estimate is probably low: thinking counts as output, and 12 full tool results would add more input than assumed. Measure before promising a figure.

- **Caching:** fixed system prompt and tool order first, incident data after, history only appended to. Check `cache_read_input_tokens` in tests.
- **Refusals:** incident text can resemble security content. Use the API's server-side fallback option (beta) where the model supports it; Haiku 5.5 does not. Add up cost across every attempt in `usage.iterations`, store the model that answered, and use the heuristic report if no attempt succeeds.
- **Provider interface:** one method, `runTurn(messages, tools, schema)`, with a Claude implementation and a scripted fake for tests. A second provider is not planned.

## 10. Prompts

Prompts live in `packages/ai-worker/src/prompts/<name>/vN.ts`. Each run stores its version. A changed prompt means a new version and a passing eval run. No prompt database or editor is needed.

## 11. Memory

The agent keeps no memory between runs. Learning comes from stored facts: confirmed causes on past incidents, returned by `get_related_incidents`. An admin records these on the **incident** (`confirmed_category`, `confirmed_cause`), whether or not AI ran. Only causes confirmed by a person are used, so wrong AI answers can't reinforce themselves.

## 12. Human approval

| Action | Who decides | Undo |
|---|---|---|
| Merge issues | Admin accepts a suggestion | Yes; moved fingerprints are recorded |
| Publish a postmortem | Admin | Return to draft |

Every decision is written to the audit log. Evaluation is specified in [TESTING_AND_EVALUATION_STRATEGY.md](TESTING_AND_EVALUATION_STRATEGY.md).
