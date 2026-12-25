# Next-generation technical requirements

The requirements for the redesign, each with a way to test it. Design detail lives in the linked documents and is not repeated here. This extends the project's original v1 TRD.

## 1. Scope

**In:** correct monitoring, reliable delivery, incident lifecycle, SLOs, error grouping, evidence-based investigation, production operations.
**Out:** multi-tenancy, billing, log or metric storage, on-call schedules, automatic remediation, Kubernetes, Kafka.

**Design load:** 100 services at 30-second intervals (3.3 checks a second), 10 error events a second sustained and 100 in bursts, 10 signed-in users.

## 2. Functional requirements

**Essential** is needed to call Sentinel production-ready. **Advanced** builds on that.

| ID | Requirement | Verified by | Phase | Class |
|---|---|---|---|---|
| F1 | Uptime and latency use every check in the requested window | E5 data returns 17.37% | 0 | Essential |
| F2 | Missing or old data shows as `UNKNOWN` or `null` with coverage | E5b and stopped-collector tests | 0 | Essential |
| F3 | Services can be edited and deleted | API and dashboard tests | 0 | Essential |
| F4 | Invalid input is rejected with 400 | E3, E6, E15 cases | 0 | Essential |
| F5 | Sessions can be revoked, and reuse of an old token is detected | E2 case | 0 | Essential |
| F6 | Admin and viewer roles | Route-by-route access test | 0 | Essential |
| F7 | Several collectors never run the same scheduled check twice | E14 with 3 collectors | 1 | Essential |
| F8 | No accepted check is lost to a worker crash or database outage | E7 and E9 under repeated kills | 1 | Essential |
| F9 | At most one open incident per rule | E10 returns 0 duplicates | 1 | Essential |
| F10 | Notifications retry, and failures are visible | E11 with a 10-minute outage | 1 | Essential |
| F11 | Incidents have acknowledgement, timeline and preserved history | E12, E13 cases | 1 | Essential |
| F12 | Alert rules can be managed in the dashboard | Browser test | 1 | Essential |
| F13 | Service keys can be rotated without downtime | Two keys valid together | 1 | Essential |
| F14 | SLO, error budget and burn-rate alerts | Synthetic outage tests | 2 | Advanced |
| F15 | Errors are grouped into issues with regression detection | Labelled grouping set | 3 | Advanced |
| F16 | Deploys and dependencies appear on incidents | API tests | 4 | Advanced |
| F17 | Investigations cite real evidence or say there isn't enough | Eval gate | 4 | Advanced |
| F18 | Merge suggestions and postmortem drafts need human approval | API and eval tests | 5 | Advanced |

## 3. Non-functional requirements

Targets are proposed and must be measured on the deployment host.

| ID | Requirement | Target | Phase |
|---|---|---|---|
| N1 | Delay from due time to check start | p95 under 5s | 1 |
| N2 | Delay from deciding check to accepted notification | p95 under 30s | 1 |
| N3 | Service list with 100 services | p95 under 200 ms | 2 |
| N4 | 30-day metrics for one service | p95 under 50 ms | 2 |
| N5 | Error ingest | p95 under 100 ms at 10 a second | 3 |
| N6 | Investigation time | p95 under 180s | 4 |
| N7 | Investigation size | at most 15,000 tokens as the target; hard stop at 20,000 tokens, 4 requests and 6 minutes | 4 |
| N8 | Data loss and restore time | 24h and 2h | 0 |
| N9 | Test coverage of worker, collector and notifier logic | at least 80% of statements | 1 |
| N10 | Known critical or high production vulnerabilities | 0, or a written exception | 0 |
| N11 | Memory for all application services with AI off | under 1 GB; to be measured | 2 |

## 4. Constraints

- TypeScript, Express, Postgres, Redis and Next.js stay.
- One host with Docker Compose is the deployment target.
- Every phase leaves `main` deployable, and existing SDK users keep working without an upgrade.
- AI is optional and off by default.

## 5. Dependencies to add

Each needs approval when its phase starts.

| Package | Phase | Purpose |
|---|---|---|
| `undici`, `ipaddr.js` | 0 | Guarded HTTP client |
| `cookie-parser` | 0 | Refresh cookie |
| `prom-client` | 1 | Metrics |
| OpenTelemetry Node SDK | 2 | Tracing |
| Local embedding runtime | 5 | Merge suggestions |
| MCP TypeScript SDK | 5 | MCP server, if built |

## 6. Design documents

[Architecture](TARGET_SYSTEM_ARCHITECTURE.md) · [Backend](BACKEND_ENGINEERING_DESIGN.md) · [GenAI](GENAI_SYSTEM_DESIGN.md) · [Database](DATABASE_EVOLUTION_PLAN.md) · [API](API_CONTRACTS.md) · [Security and reliability](SECURITY_AND_RELIABILITY_DESIGN.md) · [Testing](TESTING_AND_EVALUATION_STRATEGY.md) · [Deployment](DEPLOYMENT_AND_DEVOPS_PLAN.md) · [Migration](MIGRATION_AND_BACKWARD_COMPATIBILITY.md)

## 7. Open questions

These need the owner's decision. The stated default applies until then.

| # | Question | Default | Needed by |
|---|---|---|---|
| Q1 | Which host and domain will run the live demo? | None assumed; the deploy workflow stays manual | Phase 0 |
| Q2 | Does any real installation or data exist to migrate? | Assume yes and migrate safely | Phase 0 |
| Q3 | Will private network targets be monitored? | Allowed on upgrades, blocked on the demo | Phase 0 |
| Q4 | Answered: only free services. Groq's free plan replaces the Claude API (ADR-016) | AI stays off by default | Phase 4 |
| Q5 | What licence should Sentinel have? | The repository has no licence file, so others have no clear right to use it. MIT is a common choice | Phase 0 |
| Q6 | How long must incident and error data be kept? | The retention periods in the backend design | Phase 1 |
