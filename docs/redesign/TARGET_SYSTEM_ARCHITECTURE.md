# Target system architecture

The current architecture is in [PROJECT_BASELINE.md](PROJECT_BASELINE.md). This document shows the proposed state. **New** and **changed** parts are marked.

## 1. What changes

| Existing | Proposed |
|---|---|
| 4 backend processes and a dashboard | The same, plus **one new process**, `ai-worker`, from phase 4 |
| `packages/shared` | Kept. **New library** `packages/platform` for the code that three processes would otherwise copy |
| Redis Streams for checks, errors and notifications | Streams stay for checks and error triggers. Notifications move to a Postgres `jobs` table |
| Collector timers in memory | Due checks claimed from Postgres |
| Worker runs separate queries per step | One transaction per check |

No existing service is split, merged or rewritten in another language.

## 2. System context

```mermaid
flowchart TB
  OP([Operator]) --> S
  VW([Viewer]) --> S
  APP[Monitored app with SDK] -->|errors| S
  CI[CI pipeline] -->|deploy events| S
  S[Sentinel] -->|HTTP checks| T[(Monitored services)]
  S -->|alerts| SL[Slack, later email and webhook]
  S -.->|optional, redacted| LLM[Claude API]
  HB[External heartbeat monitor] -->|is Sentinel alive?| S
```

## 3. Containers

```mermaid
flowchart LR
  subgraph edge[Public edge]
    NG[nginx, TLS]
  end
  subgraph app[Application network]
    DASH[dashboard]
    API[api - changed]
    COL[collector - changed]
    WK[worker - changed]
    NT[notifier - changed]
    AI[ai-worker - new, phase 4]
  end
  subgraph data[Private data network]
    PG[(Postgres)]
    RD[(Redis)]
  end
  NG --> DASH
  NG --> API
  API --> PG
  API --> RD
  COL -->|claim due checks| PG
  COL -->|checks:raw| RD
  RD --> WK
  WK -->|one transaction| PG
  WK -->|pub/sub| RD
  PG -->|jobs: notify| NT
  PG -->|jobs: investigate| AI
  NT --> SLACK[Slack]
  COL --> TG[(Targets)]
  AI --> LLM[Claude API]
```

## 4. Components

| Component | Responsibility | Input → output | Main failure and response | Scaling | Key signals |
|---|---|---|---|---|---|
| **api** (Express) | Auth, REST, error ingest, live events | HTTP → Postgres, `errors:raw`, sockets | Redis down: ingest continues, live updates pause. Postgres down: 503 | Several replicas once Socket.IO has a Redis adapter; one is enough now | Request rate, errors, latency, sockets |
| **collector** | Run due checks | `check_schedules` → `checks:raw` | Crash after claim, or Postgres down: shown as a coverage gap | Add replicas; `SKIP LOCKED` splits the work | Schedule delay, in-flight checks, blocked targets |
| **worker** | Ingest checks, update rollups, run rules, manage incidents, maintenance | `checks:raw`, `errors:raw` → Postgres | Postgres down: stop reading, leave messages pending | Add consumers; work is serial per service only | Stream lag, pending age, dead-letters |
| **notifier** | Deliver notifications | `notify` jobs → channels | Channel down: backoff, then `dead` and visible | Add replicas | Delivery delay, retries, dead jobs |
| **ai-worker** (new) | Investigations, later embeddings and drafts | jobs → reports | Provider down or over budget: heuristic report stands | Concurrency 2 by default | Cost, tokens, duration, fallback rate |
| **dashboard** (Next.js) | Operator interface | API → browser | Shows "data is stale" when live updates stop | Stateless | Client errors |
| **Postgres 16** | Source of truth and job queue | | Backups and tested restore | Vertical | Connections, slow queries, job age |
| **Redis 7** | Streams, pub/sub, rate limits | | See the reliability design | Vertical | Memory, stream length |

The heuristic report also runs in `ai-worker`. With `AI_ENABLED=false` the process still starts, needs no API key and makes no external call.

**Why `ai-worker` is separate:** it holds the model API key, makes calls lasting minutes, and must be able to fail or be switched off without touching alerts. No other new process is justified.

**`packages/platform`** (library, not a service) contains: stream consumer with recovery, job queue client, guarded HTTP client, logger, metrics and tracing setup, Postgres pool. It holds no business rules.

## 5. Component view: worker

```mermaid
flowchart LR
  SC[Stream consumer] --> CH[Check handler]
  SC --> EH[Error trigger handler]
  CH --> TX[Transaction]
  subgraph TX[One transaction per check]
    L[Lock service] --> I[Insert check] --> RU[Update rollup] --> RE[Rule engine] --> IM[Incident manager] --> JQ[Enqueue jobs]
  end
  EH --> RE2[Rule engine, same code path]
  TX --> ACK[Acknowledge] --> PUB[Publish live event]
  MT[Maintenance loop] --> RET[Retention, daily rollup, lease sweep]
```

## 6. Sequences

### 6.1 Failed check to alert

```mermaid
sequenceDiagram
  participant C as collector
  participant R as Redis
  participant W as worker
  participant P as Postgres
  participant N as notifier
  participant S as Slack
  C->>P: claim due services (SKIP LOCKED)
  C->>C: guarded HTTP check
  C->>R: XADD checks:raw
  R->>W: XREADGROUP
  W->>P: BEGIN, lock service, insert check, rollup, rules
  W->>P: open incident + event + notify job + investigate job, COMMIT
  W->>R: XACK, then PUBLISH
  N->>P: claim notify job
  N->>S: POST
  alt accepted
    N->>P: delivery sent, job done
  else failed
    N->>P: retry later with backoff
  end
```

### 6.2 Worker crash

```mermaid
sequenceDiagram
  participant R as Redis
  participant A as worker A
  participant B as worker B
  participant P as Postgres
  R->>A: message m
  A->>P: COMMIT
  Note over A: crash before XACK
  B->>R: XAUTOCLAIM after 60s idle
  R->>B: message m, second delivery
  B->>P: INSERT ... ON CONFLICT DO NOTHING, 0 rows
  Note over B,P: rollup and rules skipped, nothing doubled
  B->>R: XACK
```

### 6.3 Investigation

```mermaid
sequenceDiagram
  participant P as Postgres
  participant A as ai-worker
  participant M as Claude API
  participant U as Operator
  A->>P: claim investigate job (60s after open)
  A->>P: save heuristic report
  A->>P: still open? AI enabled? budget reserved?
  loop up to 8 turns
    A->>M: messages + read-only tools
    M-->>A: tool calls
    A->>P: scoped, read-only queries
    A->>P: store step and evidence IDs
  end
  M-->>A: structured report
  A->>A: check schema and every citation
  A->>P: save report, tokens, cost
  U->>P: feedback: correct, partly or wrong
```

## 7. Data flow and storage

```mermaid
flowchart LR
  CK[Check result] --> RAW[checks, 35 days, 14 from phase 2] 
  CK --> R5[5-minute rollup, 35 days] --> R1[daily rollup, 400 days]
  R5 --> SLO[SLO and burn rate]
  RAW --> RULES[Rules] --> INC[Incidents, kept]
  ERR[Error event] --> EV[error_events, 30 days]
  ERR --> ISS[Issues, kept]
  INC --> INV[Investigation]
  ISS --> INV
  DEP[Deploys] --> INV
  RB[Runbooks] --> INV
```

## 8. Trust boundaries

```mermaid
flowchart LR
  subgraph U[Untrusted]
    B[Browser] 
    A[Apps using keys]
    X[Check responses]
  end
  subgraph T[Trusted application]
    API[api]
    COL[collector]
    WK[worker]
  end
  subgraph Q[Restricted: ai-worker]
    AG[Agent loop]
    RO[(read-only DB role)]
  end
  subgraph E[External]
    LLM[Claude API]
    CHN[Channels]
  end
  B -->|JWT, rate limit| API
  A -->|scoped key, size and rate limit| API
  X -->|status and time only| COL
  API --> WK
  WK -->|job with IDs only| AG
  AG --> RO
  AG -->|redacted| LLM
  WK -->|escaped text| CHN
```

Check response bodies are never stored or sent to the model.

## 9. Integrations

| Integration | Direction | Auth | Phase |
|---|---|---|---|
| Sentinel SDK | in | service key, `errors:write` | exists |
| CI deploy event | in | service key, `deploys:write` | 4 |
| Slack | out | webhook URL secret | exists |
| Claude API | out | API key held only by `ai-worker` | 4 |
| Metrics scraper, trace collector | out | private network | 2 |
| Email, signed webhook | out | SMTP secret; HMAC-SHA256 | 5 |
| MCP client | in | personal token; needs design first | 5 |
