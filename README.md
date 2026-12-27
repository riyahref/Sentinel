# Sentinel

Self-hosted uptime and error monitoring for small services.
Sentinel checks your endpoints, collects application errors, evaluates alert rules and opens incidents, then pings Slack and updates a live dashboard.

![CI](https://github.com/riyahref/Sentinel/actions/workflows/ci.yml/badge.svg)

## How it works

```mermaid
flowchart LR
  subgraph You
    APP[Your app + Sentinel SDK]
    OP[Operator]
  end
  APP -- "POST /v1/errors (X-Sentinel-Key)" --> API
  OP --> DASH[Dashboard - Next.js]
  DASH -- REST + Socket.IO --> API[API - Express]
  COL[Collector] -- HTTP checks --> TARGETS[(Your services)]
  COL -- check results --> RS[(Redis Streams)]
  RS --> WK[Rule worker]
  WK -- open / resolve incidents --> PG[(Postgres)]
  API <--> PG
  PG -- due checks --> COL
  PG -- notification jobs --> NT[Notifier] --> SLACK[Slack]
  PG -- investigations --> AI[AI worker]
  AI -. redacted evidence, off by default .-> GROQ[Groq]
```

| Package | Role |
|---|---|
| `packages/api` | REST API: sessions, accounts with roles, services, checks, errors, alert rules and incidents. Runs migrations on start in development and pushes live updates over Socket.IO. |
| `packages/collector` | Takes due checks from the schedule in Postgres and writes results to a Redis Stream. Several can share the work. |
| `packages/worker` | Consumer-group reader that evaluates rules: **consecutive failures**, **error rate** and **p95 latency**. Opens or resolves incidents. One worker at a time also runs maintenance: retention, backstops and self-alerts. |
| `packages/notifier` | Delivers notification jobs from Postgres to Slack, with retries. |
| `packages/ai-worker` | Explains each incident with fixed rules and, only if you switch it on, with a model on Groq's free plan. |
| `packages/shared` | Shared types, schemas and stream names. |
| `packages/platform` | Stream consumer, job queue, incident lifecycle, metrics server, the HTTP client that refuses internal addresses, and the shared logger. |
| `packages/sentinel-sdk` | Express error middleware that reports errors to Sentinel. |
| `apps/dashboard` | Public home page at `/`, and the dashboard behind the sign-in: service health, latency, errors and incidents. |

A few design choices:
- **Redis Streams with consumer groups** decouple collection from evaluation, so the worker can restart without losing results. Another worker takes over what a dead one had read, and what nobody can handle goes to a dead-letter stream.
- **A check and everything it causes is one transaction**: the result, the incident, its timeline and the notification job. A repeated message changes nothing.
- **API keys are stored as SHA-256 hashes**. The plaintext key is shown once. A service can have several, so keys can be replaced without a gap.
- **Rules are small, pure functions**, unit-tested without a database (`packages/worker/src/rules`).

## Look around first

```bash
npm run demo             # http://localhost:4310, needs only Docker and Node
npm run demo:remove      # removes the demo and nothing else
```

Twelve invented services with 30 days of history, one of them failing now. It prints the accounts to sign in with. It has no way to the internet, so nothing leaves your computer.

## Quick start (Docker)

```bash
git clone https://github.com/riyahref/Sentinel.git
cd Sentinel
cp .env.example .env          # works as it is; SLACK_WEBHOOK_URL is optional
docker compose up --build
```

- Home page: http://localhost:3001, and the dashboard at http://localhost:3001/overview
- API: http://localhost:3000

On first start the API runs migrations and creates an admin account, `admin@sentinel.local`, with a generated password that it prints once: `docker compose logs api`. To choose your own, set `SENTINEL_ADMIN_EMAIL` and `SENTINEL_ADMIN_PASSWORD` (at least 12 characters) before the first start.

Without a `JWT_SECRET` the API makes a random one at every start, which is fine for development. To keep one, set the output of `openssl rand -hex 32` in `.env`. A short, placeholder or published value is replaced by a random one here, and production refuses to start with it.

Locked out? `docker compose exec api node packages/api/dist/scripts/resetPassword.js --email <email>` prints a new password.

## Local development

Requirements: Node 24, Postgres 16 and Redis 7 (or just `docker compose up postgres redis`).

```bash
npm install
npm run build            # builds @sentinel/shared and @sentinel/platform first, then the rest
npm run dev:api          # :3000
npm run dev:collector
npm run dev:worker
npm run dev:notifier
npm run dev:ai-worker
npm run dev:dashboard    # :3001
```

## Why did it break?

About a minute after an incident opens, its page shows a likely cause with the evidence next to each claim. Fixed rules write this, without AI and without sending anything anywhere. They know more when your pipeline reports deploys (`POST /v1/deploys`, with a key that may report deploys, from the service's Settings), and when you enter which services depend on each other (also there) and your runbooks.

A model can write a second, longer report. It is **off by default**. To try it, read "What is sent to Groq" below, set `AI_ENABLED=true` and `GROQ_API_KEY` in `.env`, and tick "AI investigations" in the settings of a service. The model can only read, only redacted evidence, and only of that service and those it depends on. **Its accuracy has not been measured yet.** Reaching a limit of the free plan never delays an alert.

### What is sent to Groq

Nothing, unless you switch it on as described above. Then up to 4 requests for an investigation, with:
- the rule and times of the incident, the names of the service and of those it depends on
- counts, latency and error codes of checks
- errors your app reported: title, message, start of the stack trace, route, release
- summaries of deploys, matching parts of runbooks, and causes you confirmed for earlier incidents

Never sent: URLs of services, accounts, sessions, keys and settings. Passwords, tokens, emails, IP addresses and long numbers are removed by patterns, which **miss some cases**, such as names of people or short customer numbers. Leave AI off for a service whose errors can hold such data. Groq can keep inputs for up to 30 days unless you switch on "Zero Data Retention" in your account.

## Report errors from your app

```ts
import express from "express";
import { createSentinelMiddleware } from "@sentinel/sdk";

const app = express();
// ...your routes...
app.use(createSentinelMiddleware({
  sentinelUrl: "http://localhost:3000",
  apiKey: process.env.SENTINEL_API_KEY, // from the dashboard, per service
  release: "1.4.2", // optional, or set SENTINEL_RELEASE
}));
```

The middleware passes the error on to your own handlers first, then reports it in the background. Sentinel groups the same error into one issue.

## API

All routes are under `/v1`. Operator routes use `Authorization: Bearer <jwt>`: viewers can read, admins can change things. Error ingestion uses `X-Sentinel-Key`.

| Method | Path | Purpose |
|---|---|---|
| POST | `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/password` · GET `/auth/me` | Sessions. The refresh token is an `HttpOnly` cookie |
| GET / POST / PATCH | `/users`, `/users/:id` | Accounts, for admins |
| GET / POST | `/services` | List and register monitored services |
| GET / PATCH / DELETE | `/services/:id` | Read, change or delete one |
| GET | `/services/:serviceId/checks` | Recent check results |
| POST | `/errors` | Ingest an error event (API key) |
| GET | `/services/:serviceId/errors` | Errors for a service |
| GET | `/services/:serviceId/issues` | Issues of a service, by last seen or by priority |
| GET / PATCH | `/issues/:id` · GET `/issues/:id/events` | One issue and its errors. Admins resolve, ignore or reopen it |
| CRUD | `/services/:serviceId/alert-rules`, `/alert-rules/:id` | Alert rules |
| GET | `/services/:serviceId/incidents` | Incidents of a service |
| GET | `/incidents`, `/incidents/:id` | All incidents, and one with its timeline and notifications |
| POST | `/incidents/:id/acknowledge` | Acknowledge an incident |
| GET / POST | `/services/:serviceId/api-keys` · DELETE `/api-keys/:id` | API keys of a service, for admins |

## Tests

Tests use a real Postgres 16 and Redis 7, so Docker must be running.

```bash
npm run build:packages
npm run test:infra:up                    # throwaway servers on 127.0.0.1:55432 and :56379
npm test                                 # every package
npm test --workspace @sentinel/worker    # one package
npm run test:infra:down
```

The tests empty the databases they use, so they refuse any server that `test:infra:up` didn't start. They ignore `DATABASE_URL` and `REDIS_URL`. CI runs the same commands.

The production stack has tests of its own. They build and start everything in containers with throwaway secrets:

```bash
npx playwright install chromium
npm run test:stack     # through nginx with HTTPS, in a real browser
npm run test:deploy    # upgrade and going back, on a throwaway server
npm run test:backup    # backup, total loss, restore
npm run test:rollback         # from Phase 0 to this version, back, and forward again
npm run test:rollback:issues  # the same from Phase 1, with errors and issues
```

Three longer checks need `test:infra:up` and `npm run build`:

```bash
npm run test:chaos                   # 100 random worker kills with 3 collectors, then the delays; about 4 minutes
npm run test:ingest                  # how long storing an error takes at 10 a second; about 1 minute
npm run test:notification-outage     # a real 10-minute outage of the channel
```

## Limitations

- Slack is the only notification channel.
- History is limited: checks are kept for 35 days and error events for 30.
- Errors are grouped by fixed rules. On the newest 83 held-out pairs, 92% of the errors put together belonged together, and 81% of those that belong together were found. The pairs are invented.
- Issues are never deleted. Messages with changing names that aren't in quotes make a new issue for each name, so the table can grow without limit.
- Single tenant: one operator team per deployment.

## Folders

| Folder | Content |
|---|---|
| `apps/dashboard` | The website |
| `packages` | The services and the code they share |
| `demo` | Invented data for `npm run demo` |
| `deploy` | [Deployment guide](deploy/DEPLOYMENT_GUIDE.md), nginx, deploy and backup scripts |
| `e2e` | Browser tests |
| `examples/fault-lab` | A small shop with faults on purpose, which produces the test incidents for the analysis |
| `scripts` | Demo, and the tests of the whole stack, load and crashes |
| `test-support` | Throwaway databases for the tests |

`docker-compose.yml` is for development, `compose.production.yml` for a server, `compose.scale.yml` adds a second API to it, and `compose.demo.yml` is the demo.
