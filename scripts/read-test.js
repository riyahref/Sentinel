"use strict";

/**
 * N3 and N4: measures the service list with 100 services and the 30-day metrics of one service, with 30 days of
 * checks every 30 seconds, about 8.6 million rows. Uses a throwaway Postgres on disk.
 *
 *   node scripts/read-test.js [--old <server.js of an older API>] [--plans <file>] [--services 100] [--keep] [--reuse sentinel-load-<number> [--filled]]
 *
 * Needs `npm run build`. With --old, that version answers the same requests on the same data first.
 */

const { spawn, execFileSync } = require("child_process");
const { randomBytes } = require("crypto");
const { once } = require("events");
const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");
const { docker, Servers, describeMachine, percentile, sleep } = require("./lib/loadServers");

const ROOT = path.resolve(__dirname, "..");
const option = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? fallback : process.argv[at + 1];
};
const SERVICES = Number(option("services", 100));
const REQUESTS = 60;
const PORT = 3986;
const TARGETS = { list: 200, metrics30d: 50 };

async function measure(name, script, env, serviceIds, paths, requests = REQUESTS) {
  const admin = { email: env.SENTINEL_ADMIN_EMAIL, password: env.SENTINEL_ADMIN_PASSWORD };
  const api = spawn(process.execPath, [script], { env, stdio: ["ignore", "ignore", "inherit"] });
  try {
    const url = `http://127.0.0.1:${PORT}`;
    for (let tries = 0; !(await fetch(`${url}/healthz`).then((response) => response.ok, () => false)); tries++) {
      if (tries > 100 || api.exitCode !== null) throw new Error("The API did not start");
      await sleep(300);
    }
    const login = await fetch(`${url}/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(admin) });
    if (!login.ok) throw new Error(`Login answered ${login.status}: ${await login.text()}`);
    const headers = { Authorization: `Bearer ${(await login.json()).accessToken}` };
    const result = {};
    for (const [label, pathOf] of Object.entries(paths)) {
      // The API allows 300 reads a minute for each user. This Redis holds nothing but these counters.
      docker("exec", "-e", `REDISCLI_AUTH=${env.REDIS_PASSWORD}`, env.REDIS_CONTAINER, "redis-cli", "FLUSHALL");
      const times = [];
      for (let n = -3; n < requests; n++) {
        const started = performance.now();
        const response = await fetch(url + pathOf(serviceIds[(n + 3) % serviceIds.length]), { headers });
        const text = await response.text();
        if (!response.ok) throw new Error(`${label}: ${response.status} ${text.slice(0, 200)}`);
        if (n >= 0) times.push(performance.now() - started); // The first ones warm up.
      }
      result[label] = percentile(times, 0.95);
      console.log(`${name}, ${label}: p50 ${percentile(times, 0.5).toFixed(0)} ms, p95 ${percentile(times, 0.95).toFixed(0)} ms, slowest ${Math.max(...times).toFixed(0)} ms (${requests} requests, one at a time)`);
    }
    return result;
  } finally {
    api.kill();
    if (api.exitCode === null) await once(api, "exit");
  }
}

async function load(pool) {
  await pool.query("INSERT INTO services (name, url, created_at) SELECT 'service ' || n, 'http://localhost/' || n, now() - interval '31 days' FROM generate_series(1, $1::int) n", [SERVICES]);
  // Built afterwards, because random keys make loading several times slower. No query here uses this index.
  await pool.query("ALTER TABLE checks DROP CONSTRAINT checks_pkey");
  // In time order across services, as the worker stores them, in 4 parallel parts.
  await Promise.all([0, 1, 2, 3].map((part) =>
    pool.query(
      `INSERT INTO checks (service_id, checked_at, status_code, latency_ms, success)
       SELECT s.id, now() - t * interval '30 seconds', 200, (40 + 400 * random() ^ 3 + CASE WHEN random() < 0.01 THEN 3000 * random() ELSE 0 END)::int, random() > 0.01
       FROM generate_series(($1::int + 1) * 21600 - 1, $1::int * 21600, -1) t CROSS JOIN services s`, [part])));
  // Docker gives a container 64 MB of shared memory, too little for parallel maintenance.
  await pool.query("ALTER DATABASE sentinel_test_load SET max_parallel_maintenance_workers = 0");
  const client = await pool.connect();
  await client.query("SET max_parallel_maintenance_workers = 0; SET maintenance_work_mem = '256MB'; ALTER TABLE checks ADD PRIMARY KEY (id)");
  client.release(true);
  await pool.query("VACUUM (ANALYZE, PARALLEL 0)");
}

async function main() {
  const servers = new Servers();
  const pools = [];
  try {
    if (option("reuse")) servers.attach(option("reuse"));
    else await servers.start();
    console.log(describeMachine());
    const env = {
      ...process.env, NODE_ENV: "test", PORT: String(PORT), DATABASE_URL: servers.databaseUrl, REDIS_URL: servers.redisUrl,
      REDIS_PASSWORD: servers.password, REDIS_CONTAINER: servers.redis, JWT_SECRET: randomBytes(32).toString("hex"), SENTINEL_ADMIN_EMAIL: "load@sentinel.test", SENTINEL_ADMIN_PASSWORD: `reads-${servers.password}`,
    };
    Object.assign(process.env, { DATABASE_URL: servers.databaseUrl });
    const pool = new Pool({ connectionString: servers.databaseUrl, max: 4 });
    pools.push(pool);
    const { logger } = require(path.join(ROOT, "packages/api/dist/config/logger"));
    logger.level = "silent";
    await require(path.join(ROOT, "packages/api/dist/db/migrate")).runMigrations(pool);
    let started = Date.now();
    if (!option("reuse")) await load(pool);
    const size = async (table) => (await pool.query(`SELECT count(*)::int AS rows, pg_size_pretty(pg_total_relation_size('${table}')) AS size FROM ${table}`)).rows[0];
    const checks = await size("checks");
    console.log(`${SERVICES} services, ${checks.rows} checks (${checks.size}), ready after ${((Date.now() - started) / 1000).toFixed(0)} s`);
    const ids = (await pool.query("SELECT id FROM services ORDER BY name")).rows.map(({ id }) => id);

    const list = () => "/v1/services";
    const details = (id) => `/v1/services/${id}`;
    if (option("old")) await measure("before", path.resolve(option("old")), env, ids, { list, details });
    const paths = { list, details, metrics24h: (id) => `/v1/services/${id}/metrics?range=24h`, metrics7d: (id) => `/v1/services/${id}/metrics?range=7d`, metrics30d: (id) => `/v1/services/${id}/metrics?range=30d` };
    const newApi = path.join(ROOT, "packages/api/dist/server.js");
    if (!process.argv.includes("--filled")) {
      await pool.query("TRUNCATE check_rollups_5m, check_rollups_1d");
      // Some requests are enough: this state ends when the worker has filled the rollups.
      await measure("new code without rollups", newApi, env, ids, { list, metrics30d: paths.metrics30d }, 10);

      started = Date.now();
      console.log(execFileSync(process.execPath, [path.join(ROOT, "packages/worker/dist/scripts/backfillRollups.js")], { env, encoding: "utf8" }).trim().split("\n").at(-1));
      console.log(`Backfill: ${((Date.now() - started) / 1000).toFixed(0)} s. 5-minute rows: ${JSON.stringify(await size("check_rollups_5m"))}, daily rows: ${JSON.stringify(await size("check_rollups_1d"))}`);
    }
    await pool.query("VACUUM (ANALYZE, PARALLEL 0)");
    const after = await measure("with rollups", newApi, env, ids, paths, 200);

    if (option("plans")) {
      // The statements of the API itself, by letting it explain them.
      const services = require(path.join(ROOT, "packages/api/dist/repositories/servicesRepository"));
      const metrics = require(path.join(ROOT, "packages/api/dist/repositories/metricsRepository"));
      const api = require(path.join(ROOT, "packages/api/dist/config/db")).pool;
      pools.push(api);
      const query = api.query.bind(api);
      const plans = [];
      const explain = async (title, call) => {
        api.query = async (text, values) => {
          const { rows } = await query(`EXPLAIN (ANALYZE, BUFFERS) ${text}`, values);
          plans.push(`## ${title}\n\n${rows.map((row) => row["QUERY PLAN"]).join("\n")}\n`);
          return { rows: [] };
        };
        // The last of three, because the first one reads from disk what others have pushed out of memory.
        for (let n = 0; n < 3; n++) await call().catch(() => {});
        plans.splice(-3, 2);
      };
      await explain("Service list", () => services.listServicesWithHealth());
      await explain("30-day metrics of one service", () => metrics.getDays(ids[0], 30, 7200, 30));
      fs.writeFileSync(option("plans"), plans.join("\n"));
    }
    for (const [label, limit] of Object.entries(TARGETS)) {
      console.log(`${after[label] < limit ? "met   " : "MISSED"} ${label}: p95 ${after[label].toFixed(0)} ms, target under ${limit} ms`);
      if (after[label] >= limit) process.exitCode = 1;
    }
  } finally {
    await Promise.all(pools.map((pool) => pool.end()));
    if (process.argv.includes("--keep")) console.log(`Kept ${servers.postgres} and ${servers.redis}`);
    else servers.stop();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
