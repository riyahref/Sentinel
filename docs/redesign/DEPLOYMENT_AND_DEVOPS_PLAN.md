# Deployment and DevOps plan

## 1. Current problems

**Do this first:** make the deploy workflow manual. It fails today only because the server host is missing. Adding that secret would immediately publish the known JWT secrets and open the database ports.

| Problem | Evidence | Fix |
|---|---|---|
| Deploy runs without waiting for CI, and has never succeeded | D6, run history | Deploy job depends on CI; stays manual until a host exists |
| Images are built on the server with `git reset --hard` | `deploy.yml` | Build once in CI, pull by commit tag |
| Base Compose file leaks development secrets into production | E16 | A standalone production file, not an overlay |
| Dashboard addresses fixed at build time | D2 | Use same-origin paths |
| HTTPS setup is undone by each deploy | The guide edits the tracked `nginx.conf`, then deploy runs `git reset --hard`. Certificates are also written to a folder nginx doesn't mount | Domain from the environment; one certificate location |
| Rollback is impossible | `docker image prune -f` removes the previous untagged image | Tagged images in a registry |
| Development ports stay open in production | An override file adds ports, never removes them | Ports only in a development override |
| nginx sends dashboard traffic to the wrong port | D3 | Port 3001 |

## 2. Environments

| | Local | CI | Demo / production |
|---|---|---|---|
| Start | `docker-compose.yml` | Service containers and stack test | `compose.production.yml` |
| Secrets | Development values | Temporary | `.env.production` on the host, mode 600, never in Git |
| Ports | Local | None | 80 and 443 only |
| AI | Off or scripted fake | Scripted fake | Off until enabled |

The API refuses to start in production when a secret is missing, shorter than 32 characters, a known development value or a `CHANGE_THIS` placeholder. Each container receives only the variables it needs. `.env.production` is added to `.gitignore` and `.dockerignore`; today it is in neither.

## 3. Hosting

One Linux server running Docker Compose. Nothing measured so far needs more. Start with 2 vCPU and 4 GB of memory, then adjust from N11 results.

- nginx ends TLS and serves the dashboard and API from **one origin**. `/v1` and `/socket.io` go to the API and everything else to the dashboard.
- Certificates renew automatically, and expiry is itself monitored.
- Containers run as non-root with memory limits, health checks, restart policy and log rotation.
- Postgres and Redis sit on a private network with passwords. On an existing volume, `POSTGRES_PASSWORD` has no effect, so change it with `ALTER ROLE`. Redis uses an append-only file and `noeviction`, because evicting a stream loses data.

## 4. Pipeline

```mermaid
flowchart LR
  A[Push] --> B[Lint, types, unit]
  B --> C[Integration, migration, audit]
  C --> D[Build images]
  D --> E[Stack and browser tests]
  E -->|main only| F[Publish images by commit]
  F --> G{Approve}
  G --> H[Back up] --> I[Migrate] --> J[Start new images]
  J --> K{Healthy?}
  K -->|no| L[Start previous tag]
  K -->|yes| M[Record deploy]
```

- Test the same images that are later deployed.
- Migrations run as a separate one-off step with their own database role. The API no longer migrates at startup.
- Deploy the exact commit that was tested, one deploy at a time, through a non-root SSH user with a pinned host key.
- GitHub Actions are pinned by commit, and jobs get the smallest permissions they need.
- Sentinel records its own deploys through `/v1/deploys` from phase 4.

## 5. Release order

1. Back up and check the file.
2. Run the migration.
3. Start `notifier`, then `worker`, `api`, `collector`, `dashboard`. Consumers go before producers, so new message forms always have a reader.
4. Wait for `/readyz`, then run a smoke test: sign in, check a known service, send a test notification.
5. Watch schedule delay, pending messages and dead jobs for 15 minutes.

Expect a few seconds of API downtime on a single host; the current guide's "zero-downtime" wording should go. Checks and errors arriving then are buffered or retried where the sender supports it; the current SDK does not retry, so a few error events may be missed.

## 6. Rollback

Start the previous tag. No down-migrations. Check the minimum version in the migration document first, because older versions ignore roles. If a migration damaged data, stop writers and restore the backup taken in step 1. Rehearse both before phase 1 ends.

## 7. Observability

- **Logs:** JSON to stdout, with service, version, request ID and trace ID. Secrets and headers are redacted.
- **Metrics:** Prometheus format on a private port. Labels never include service names or URLs without a limit.
- **Traces:** trace context travels in HTTP headers, stream fields and the `jobs.trace_context` column. Sample 10% of routine checks and all failures.
- **Dashboards:** an optional Compose profile with Prometheus and Grafana. It isn't required to run Sentinel.
- **External heartbeat:** required, because a dead server can't report itself.

## 8. Demo site

- A separate host with synthetic data and no real secrets.
- Viewer account only, and no public admin. Rate limits for it work by address.
- Private targets blocked, fixed service list, data reset nightly.
- AI reports come from recorded runs. Live AI runs are never open to the public.

## 9. Runbooks to write

API down, Postgres full, Redis down, growing stream, dead notifications, failed migration, restore, secret rotation, AI spend alert. Load them into Sentinel's own runbook feature in phase 4.
