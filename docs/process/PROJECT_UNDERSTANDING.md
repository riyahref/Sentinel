# Sentinel Project Understanding

## What Sentinel Is

Sentinel is a self-hosted observability dashboard for your own production side projects. Its job is to monitor service uptime and latency, ingest structured application errors, evaluate alert rules, store incident history, and show all of that in a dashboard with live updates.

The core value of the project is not just "does the app build?" but "what happens after deploy?" Sentinel is meant to give you visibility into operational health so you can detect problems before a user reports them.

## Why This Is a Strong Resume Project

Sentinel is a strong resume and interview project because it shows production-minded backend engineering rather than a toy CRUD app. The project demonstrates:

- Typed TypeScript boundaries across packages
- Service-oriented architecture inside a monorepo
- Queue-based ingestion instead of direct write coupling
- Durable health/event storage in PostgreSQL
- Alerting and incident lifecycle design
- Realtime dashboard updates
- Containerized local setup and production deployment thinking
- Testing, restart safety, and CI/CD discipline

If built well, this project communicates that you understand reliability, async workflows, data modeling, and internal-tools style system design.

## What The TRD Requires For v1

The TRD dated July 25, 2026 defines Sentinel as a five-part system:

1. `collector`
2. `api`
3. `worker`
4. `notifier`
5. `dashboard`

For v1, Sentinel should:

- Monitor external HTTP(S) services on a configurable interval
- Record uptime and latency data
- Ingest application error events through a small SDK or middleware
- Store health and error history durably
- Evaluate alert rules and open incidents when thresholds are breached
- Send notifications through Slack, email, or webhook
- Show current status, latency percentiles, uptime percentages, and incident history in a dashboard
- Survive restarts without silently losing queued data
- Run locally through a single `docker compose up`

The TRD also makes a few important scope boundaries clear:

- No distributed tracing in v1
- No multi-tenant accounts
- No auto-remediation
- No full log aggregation platform

## Current Repo State As Of July 26, 2026

The repository already has an early foundation in place. It is not starting from zero.

### Current structure

- Root npm workspace monorepo
- `packages/api`
- `packages/shared`

### What already exists

The API package currently includes:

- Express app bootstrap
- `GET /healthz`
- `GET /v1/services`
- `POST /v1/services`
- Request JSON parsing
- Postgres connection pooling through `pg`
- A first SQL migration for the `services` table
- Route/controller/model layering for the existing services endpoints

The shared package currently includes:

- Zod schema for creating a monitored service
- Exported shared TypeScript type inferred from that schema

### Current implemented interface

Already present in the codebase:

- `GET /healthz`
- `GET /v1/services`
- `POST /v1/services`

Current shared service creation shape:

- `name`
- `url`
- `checkIntervalSeconds`
- `expectedStatusCode`
- `timeoutMs`

### What is not built yet

The following major v1 capabilities are still missing:

- Service detail, update, and delete endpoints
- Checks history endpoints
- Errors history endpoints
- Incidents endpoints
- Auth and JWT flow
- Error-reporting endpoint at `POST /v1/errors`
- API key flow for monitored services
- Collector process
- Redis Streams or BullMQ queue infrastructure
- Worker process for ingestion
- Idempotent dedupe logic for stream replay safety
- Alert rule evaluation engine
- Incident open/recover lifecycle
- Slack, email, or webhook notifier integration
- Dashboard frontend
- Socket.io live updates
- Docker and Docker Compose setup
- Automated tests
- CI/CD pipeline

## Target Architecture From The TRD

Sentinel should be built as a small internal-tool style system with clean boundaries between collection, ingestion, persistence, alerting, and presentation.

### `collector`

- Schedules HTTP checks for registered services
- Measures availability and latency
- Pushes raw check results to Redis Streams
- Must not write directly to PostgreSQL

### `api`

- Owns REST endpoints
- Owns authentication
- Exposes the error-reporting ingestion endpoint for monitored apps
- Serves data needed by the dashboard
- Publishes live updates through Socket.io

### `worker`

- Consumes `checks:raw` and `errors:raw`
- Validates payloads
- Writes durable records into PostgreSQL
- Evaluates alert rules after ingestion
- Creates and resolves incidents

### `notifier`

- Sends Slack, email, or webhook notifications
- Can live inside the worker in v1
- Can be split into its own service later if needed

### `dashboard`

- Shows current service status
- Shows uptime summaries and latency charts
- Shows recent checks, error events, and incidents
- Receives live updates rather than relying only on manual refresh

### Infra responsibilities

- PostgreSQL is the system of record
- Redis provides queueing and cache responsibilities
- Socket.io provides live transport to the dashboard
- Docker Compose should run the full local environment

## Build Understanding And Likely Implementation Order

Based on the TRD and the current repo state, the most natural build path is:

1. Finish the service registry surface so monitored services can be fully managed
2. Add the collector and start generating structured check results
3. Introduce Redis Streams and move ingestion behind a worker
4. Add idempotent persistence and dedupe safeguards
5. Add the error-reporting SDK and `POST /v1/errors`
6. Implement alert rules, incident lifecycle, and notification flow
7. Build dashboard APIs first, then the frontend views
8. Add Socket.io live updates
9. Add auth, rate limiting, health dependency checks, and operational hardening
10. Add Docker, tests, CI/CD, and deployment support

This order follows the TRD well and keeps the system evolving from a basic registry into a resilient observability platform.

## Public Interfaces To Keep In Mind

### Interfaces already present

- `GET /healthz`
- `GET /v1/services`
- `POST /v1/services`

### Interfaces planned for v1

- `POST /v1/auth/login`
- `POST /v1/auth/refresh`
- `GET /v1/services/:id`
- `PATCH /v1/services/:id`
- `DELETE /v1/services/:id`
- `GET /v1/services/:id/checks`
- `GET /v1/services/:id/errors`
- `GET /v1/services/:id/incidents`
- `POST /v1/errors`
- Live dashboard updates over Socket.io

## Architecture Rules And Engineering Principles To Preserve

These are the most important implementation rules already implied by the TRD and current direction:

- Do not let the collector write directly to PostgreSQL
- Keep route/controller/service or controller/repository separation clean
- Keep business logic out of Express route handlers
- Keep alert evaluation logic unit-testable and as pure as possible
- Prefer durable ingestion and restart safety over shortcuts
- Treat incidents and notifications as first-class product behavior, not side effects
- Keep secrets in environment variables and out of logs
- Build this like a small internal platform, not a demo-only uptime checker

## What This Project Is Really Proving

Sentinel is not only about monitoring services. It is a project that proves you can design and build:

- A system with multiple cooperating components
- A durable ingestion pipeline
- A backend with typed contracts and validation
- Operationally meaningful persistence and alerting flows
- A frontend that reflects live system state
- A deployable developer-owned platform with clear growth paths

That is what makes it valuable as a resume project.

## Out Of Scope For v1

To avoid scope drift, these remain out of scope unless intentionally added later:

- Distributed tracing / OpenTelemetry spans
- Multi-user or multi-tenant account management
- Automatic remediation or self-healing actions
- Full log ingestion and large-scale log search
- Datadog-scale observability breadth

## Notes For Future Prompts

This document is a project-understanding brief, not the final architecture law. When you share architecture rules later, they should either:

- be added as a new section here, or
- be used to revise this document before implementation begins

For now, this file should act as the grounding document for future build phases.
