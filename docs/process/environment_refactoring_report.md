# Environment Refactoring & Configuration Consolidation Report

This document reports the structural updates made to enforce a single source of truth for configuration variables, validate all environment dependencies at startup, and check database/Redis credentials on initialization.

## DOCKER WARNING: Running Docker Containers

As requested, we did not modify the Docker daemon’s state in this phase. However, our checks confirmed that the previous phase's Docker containers are currently running:
*   **sentinel-postgres** on port `5433`
*   **sentinel-redis** on port `6379` (overlapping with local native port)

> [!WARNING]
> Since we migrated all services to connect directly to the native Windows installations of PostgreSQL and Redis, you should clean up the residual Docker containers to free resources and ports:
> ```powershell
> docker stop sentinel-postgres sentinel-redis
> docker rm sentinel-postgres sentinel-redis
> ```

---

## 1. Directory Environment File Check

We recursively scanned the entire monorepo to find any `.env` files. 

**Result:**
Exactly one `.env` file was detected in the entire repository:
*   `D:\Sentinel\.env` (Root-level configuration)

No local `packages/*/.env` files exist, which satisfies the restriction of having a single configuration file at the repository root folder.

---

## 2. Updated Configuration Files

Below are the changes made to achieve a single configuration loading flow.

### Entrypoint Dotenv Configurations
We relocated `dotenv.config()` from `config/env.ts` submodules into each package's main entrypoint:
*   `packages/api/src/server.ts`
*   `packages/collector/src/server.ts`
*   `packages/worker/src/server.ts`

These load the root `.env` dynamically based on the file path context:
`path.resolve(__dirname, "../../../.env")`

---

## 3. Verification & Startup Logs

We validated the services one by one.

### API Service
```
> @sentinel/api@0.1.0 dev
> ts-node-dev --respawn --transpile-only src/server.ts

[INFO] 02:21:09 ts-node-dev ver. 2.0.0
{"level":30,"time":"2026-07-26T20:51:10.339Z","msg":"started successfully, connected to Redis and Postgres"}
{"level":30,"time":"2026-07-26T20:51:10.339Z","msg":"Running database migrations..."}
{"level":30,"time":"2026-07-26T20:51:10.354Z","msg":"Database migrations completed successfully."}
{"level":30,"time":"2026-07-26T20:51:10.358Z","port":3000,"service":"api","msg":"API server started"}
```

### Collector Service
```
> @sentinel/collector@0.1.0 dev
> ts-node-dev --respawn --transpile-only src/server.ts

[INFO] 02:21:26 ts-node-dev ver. 2.0.0
{"level":30,"time":"2026-07-26T20:51:27.709Z","msg":"started successfully, connected to Redis and Postgres"}
```

### Worker Service
```
> @sentinel/worker@0.1.0 dev
> ts-node-dev --respawn --transpile-only src/server.ts

[INFO] 02:21:45 ts-node-dev ver. 2.0.0
{"level":30,"time":"2026-07-26T20:51:46.432Z","msg":"started successfully, connected to Redis and Postgres"}
{"level":30,"time":"2026-07-26T20:51:46.436Z","stream":"checks:raw","group":"worker-group","msg":"Redis Stream consumer group already exists"}
{"level":30,"time":"2026-07-26T20:51:46.437Z","consumer":"worker-g4misjq1","msg":"Worker loop started; waiting for check results..."}
```

---

## 4. Environment Valdiation Failure on Missing Configuration

We simulated renaming `.env` to `.env.bak` and booting up:
```
> sentinel@0.1.0 dev:api
> npm run dev --workspace @sentinel/api

[INFO] 02:22:21 ts-node-dev ver. 2.0.0
FATAL: Environment validation failed - PORT: Invalid input: expected number, received NaN; DATABASE_URL: Invalid input: expected string, received undefined; REDIS_URL: Invalid input: expected string, received undefined
```
This logs a clear error specifying all failed parameters and halts the startup immediately.

---

## 5. Native Database Tables

Checking the local PostgreSQL instance tables:
```powershell
$env:PGPASSWORD='<your-local-password>'; psql -U postgres -d sentinel -c "\dt"
```

**Output:**
```
            List of tables
 Schema |   Name   | Type  |  Owner   
--------+----------+-------+----------
 public | checks   | table | postgres
 public | services | table | postgres
(2 rows)
```
Both `checks` and `services` exist and are managed natively in the database.
