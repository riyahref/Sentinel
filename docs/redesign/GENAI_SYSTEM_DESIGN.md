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
| **Input** | Incident, rule, a compact bundle of evidence and what the heuristic suggests. More through tools |
| **Workflow** | Section 4 |
| **Model does** | Chooses which evidence to read, weighs explanations, writes the report |
| **Code does** | Gating, budgets, scoping, redaction, queries, evidence IDs, validation, storage, heuristic report |
| **Tools** | Section 5 |
| **Output** | Section 6. Shown on the incident; a short update goes to Slack only when confidence is medium or high |
| **Failure** | Timeout, refusal, bad output, a limit or provider outage: the heuristic report, already saved, is shown and labelled as such |
| **Metrics** | Category accuracy against the baseline, unsupported-claim rate, abstention accuracy, tokens, time, operator feedback |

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
  [*] --> queued: 60s after the incident, or a button
  queued --> skipped: AI off, no key, resolved or cooling down
  queued --> fallback: no room today
  queued --> running: a model run starts
  running --> completed: report checked
  running --> fallback: limit, time, bad output, provider, second crash
  running --> running: restart after a crash, once
  queued --> failed: internal error before the heuristic report
  completed --> [*]
  fallback --> [*]
  skipped --> [*]
  failed --> [*]
```

The heuristic report is stored before the first arrow leaves `queued`. Two job queues keep it fast: `investigations` runs the fixed rules, and `model-runs` the model, so a run of minutes never holds up another incident's report.

A plain loop over Groq's HTTP API with `fetch` ([ADR-016](ARCHITECTURE_DECISION_RECORDS.md)). Runs are small on purpose, because the free plan allows 8,000 tokens a minute.

1. Code collects a compact bundle of evidence: checks, the top 5 errors, deploys, incidents of dependencies, confirmed causes and runbooks.
2. The model may ask for more in at most 2 rounds of tools.
3. The report is written in a **new, short** request that holds the evidence again as data. Groq supports tools or a strict schema in a request, not both.

| Limit | Value |
|---|---|
| Requests for each run | 4: two rounds, the report, one retry. Counted across a restart |
| Tokens for each run | Target 15,000, hard stop 20,000 |
| Wall time | 6 minutes from the first attempt, 130s of it kept for the report |
| Tool calls | 4 in each round; results of a round together about 800 tokens |
| Output | 800 tokens in a round, 1,800 for the report, reasoning included |
| Requests and tokens a minute | 10 and 8,000 (settings) |
| Requests and tokens a day | 100 and 200,000 (settings), in any 24 hours |

**Budget.** Each request adds a row to `ai_spend` that reserves its estimated input plus its whole output limit, under an advisory lock. The real use replaces it when the answer arrives. A row that was never settled counts in full, so a crash can't hide anything. A `Retry-After` is stored too, and holds for every worker.

**Estimating tokens.** UTF-8 bytes of the request divided by 3, rounded up. English text has about 4 bytes in a token, JSON and IDs about 3.

**Always leave room for the answer.** A round of tools only starts when its own size, the report's size and what was used before stay below 15,000 tokens, and at least 130 seconds are left. Otherwise the run goes straight to the report.

**What a failure does.** A failed round of tools is skipped. A failed report is repeated once, at temperature 0. A refused key or request isn't repeated. When waiting for a limit would take longer than the run has left, the heuristic report is shown at once.

**Restart.** A run lost to a crash starts again from the beginning, once, with what is left of its requests, tokens and time. A result that arrives after another process took over is dropped.

## 5. Tools

All are read-only. They use their own connection with a role that can `SELECT` only named columns of the tables below, never `users`, `sessions`, keys or the URL of a service. Results are written through a second role. Tool queries have a 2s statement timeout.

| Tool | Returns |
|---|---|
| `get_check_history` | 5-minute steps and the latest 20 checks, with error codes. Aggregates raw checks, because phase 2 isn't installed |
| `get_issues` | Issues in a window: new and regressed ones first, then the most frequent |
| `get_issue_detail` | One issue with one redacted sample event |
| `get_deploys` | Deploys in a window |
| `get_related_incidents` | Incidents of a service at that time; for the incident's own service also earlier ones of the rule with confirmed causes |
| `search_runbooks` | Up to 3 runbook sections |

- The model never sees a real ID. It names services as `SVC1`, `SVC2` and errors as `E7`, and code translates only the names of this run. A service outside the incident has no name, so it can't be asked for.
- Every piece of evidence gets a run-local ID, such as `E7`. An empty result gets one too, so "no deploys in this window" can be cited.
- Cited evidence is saved with the report as a short redacted copy plus its record ID. Raw checks are deleted after 35 days, and the report must still make sense.
- Results state the time range and whether data was missing, so an empty result isn't read as "healthy".
- The same call with the same arguments returns a short notice instead of running again.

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
1. The answer isn't cut off (`finish_reason: length`), and holds no tool calls. A refusal arrives as text that isn't a report.
2. The Zod schema passes, including lengths that Groq's strict mode can't express.
3. Every evidence ID was shown to the model in this run. Claims with none, or with an unknown one, are removed.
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

**Redaction before sending:** authorization headers, tokens, keys, passwords in URLs, emails, IP addresses and long digit strings, once when evidence is read and once more on each finished request. Pattern matching will miss some cases, so [AI_DATA_SHARING.md](AI_DATA_SHARING.md) lists exactly what is sent and what Groq may keep. Operators read it before they enable AI.

## 9. Models and cost

**Groq's free plan**, by default with `openai/gpt-oss-120b`, at `low` reasoning effort. The model is a setting. There is no per-request model router: one task and one model keep evals simple. Whether it is good enough is unknown until task 4.9 runs the held-out scenarios. If it isn't, AI stays off and the heuristic report remains.

- **Budget** in requests and tokens. At the target of 15,000 tokens a run, a day has room for about 13 runs.
- **Provider interface:** one method, `send(request)`, with an implementation for Groq and a scripted fake for tests. A second provider is not planned.
- **Caching** at the provider isn't relied on. Cached tokens are stored when they are reported.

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
