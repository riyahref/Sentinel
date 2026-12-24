/**
 * Measures GET /v1/services with 20 services and 30 days of checks at 30s intervals.
 *
 * Usage: MEASURE_DATABASE_URL=postgres://...@127.0.0.1:<port>/sentinel_test_perf \
 *          npx ts-node -T -P packages/api/tsconfig.json scripts/verify/measure_service_list.ts
 *
 * It empties the database it is given, so it accepts only a server marked as disposable. Run nothing
 * else meanwhile. The usual test server keeps its data in memory and would look too fast: start one
 * with a real disk and "-c sentinel.disposable=on".
 */
import crypto from "crypto";
import http from "http";
import { AddressInfo } from "net";
import { Client } from "pg";
const guard = require("../../test-support/guard");
const { DEFAULT_REDIS_URL } = require("../../test-support/defaults");

const SERVICES = 20;
const DAYS = 30;
const REQUESTS = 60;

async function main() {
  const databaseUrl = guard.assertTestDatabaseUrl(process.env.MEASURE_DATABASE_URL ?? "").toString();
  delete process.env.PGOPTIONS;
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  const { rows } = await client.query(
    "SELECT current_setting('sentinel.disposable', true) AS marker, current_setting('server_version_num') AS version"
  );
  guard.assertPostgresServer({ marker: rows[0].marker, versionNum: rows[0].version });

  const operator = { email: "admin@sentinel.test", password: crypto.randomBytes(16).toString("hex") };
  Object.assign(process.env, {
    PORT: "3000",
    DATABASE_URL: databaseUrl,
    REDIS_URL: process.env.TEST_REDIS_URL || DEFAULT_REDIS_URL,
    JWT_SECRET: crypto.randomBytes(32).toString("hex"),
    JWT_REFRESH_SECRET: crypto.randomBytes(32).toString("hex"),
    SENTINEL_ADMIN_EMAIL: operator.email,
    SENTINEL_ADMIN_PASSWORD: operator.password,
  });
  // Required after the environment is set, because the API reads it on import.
  const app = require("../../packages/api/src/app").default;
  const { pool } = require("../../packages/api/src/config/db");
  const { runMigrations } = require("../../packages/api/src/db/migrate");
  const { ensureFirstAdmin } = require("../../packages/api/src/services/accountsService");

  await runMigrations(pool);
  await client.query("TRUNCATE services, users CASCADE");
  await ensureFirstAdmin();
  await client.query("SET synchronous_commit = off");
  await client.query(
    `INSERT INTO services (name, url, created_at)
     SELECT 'service ' || n, 'http://localhost/' || n, now() - interval '31 days' FROM generate_series(1, $1::int) n`,
    [SERVICES]
  );
  // In time order across services, as the worker stores them.
  await client.query(
    `INSERT INTO checks (service_id, checked_at, status_code, latency_ms, success)
     SELECT s.id, now() - t * interval '30 seconds', 200, (50 + random() * 400)::int, random() > 0.01
     FROM generate_series($1::int * 2880 - 1, 0, -1) t CROSS JOIN services s`,
    [DAYS]
  );
  await client.query("VACUUM ANALYZE checks");
  const count = (await client.query("SELECT count(*)::int AS n FROM checks")).rows[0].n;

  const server = http.createServer(app).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const signIn = await fetch(`${base}/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(operator),
  });
  const { accessToken } = (await signIn.json()) as { accessToken: string };

  const times: number[] = [];
  for (let n = 0; n < REQUESTS; n++) {
    const start = performance.now();
    const response = await fetch(`${base}/v1/services`, { headers: { Authorization: `Bearer ${accessToken}` } });
    const body = (await response.json()) as unknown[];
    if (response.status !== 200 || body.length !== SERVICES) {
      throw new Error(`Unexpected response: ${response.status} with ${body.length} services`);
    }
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  const rank = (p: number) => Math.round(times[Math.ceil(p * times.length) - 1]);
  console.log(
    JSON.stringify({ services: SERVICES, checks: count, requests: REQUESTS, p50: rank(0.5), p95: rank(0.95), max: rank(1) })
  );
  process.exit(0);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
