"use strict";

/**
 * N5: measures how long POST /v1/errors takes at 10 requests a second for one minute. The database already
 * holds 200,000 errors in 1,000 issues. The errors are of every size, up to a stack of 32,000 characters.
 *
 *   node scripts/ingest-test.js
 *
 * Needs `npm run test:infra:up` and `npm run build`. Uses the compiled API and a database of its own.
 */

const { spawn } = require("child_process");
const { randomBytes, createHash } = require("crypto");
const { once } = require("events");
const path = require("path");
const { Pool } = require("pg");
const guard = require("../test-support/guard");
const { DEFAULT_DATABASE_URL, DEFAULT_REDIS_URL } = require("../test-support/defaults");

const ROOT = path.resolve(__dirname, "..");
const DATABASE = "sentinel_test_ingest";
const PORT = 3987;
const RATE = 10;
const SECONDS = 60;
const TARGET_MS = 100;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const percentile = (values, share) => [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * share) - 1)];

/** Every tenth error is new, every tenth has the longest stack. The rest repeat 20 known ones, so some meet at one issue. */
function errorNumber(n) {
  const name = n % 10 === 0 ? `fresh${"abcdefghij"[(n / 10) % 10]}${"abcdefghij"[Math.floor(n / 100) % 10]}` : `known${"abcdefghijklmnopqrst"[n % 20]}`;
  const frames = Array.from({ length: n % 10 === 5 ? 700 : 25 }, (_, line) => `    at step${line} (/app/src/orders/step${line}.ts:${line}:11)`);
  return { message: `Order ${n} failed for "customer-${n}"`, stackTrace: [`Error: Order ${n} failed`, `    at ${name} (/app/src/orders/${name}.ts:${n}:7)`, ...frames].join("\n"), route: `/orders/${n}`, release: "1.0", errorType: "Error" };
}

async function main() {
  const base = guard.assertTestDatabaseUrl(DEFAULT_DATABASE_URL);
  const redisUrl = guard.assertTestRedisUrl(DEFAULT_REDIS_URL);
  redisUrl.pathname = "/13";
  base.pathname = "/postgres";
  const admin = new Pool({ connectionString: base.toString(), max: 1 });
  const server = await admin.query("SELECT current_setting('sentinel.disposable', true) AS marker, current_setting('server_version_num') AS version");
  guard.assertPostgresServer({ marker: server.rows[0].marker, versionNum: server.rows[0].version });
  await admin.query(`DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${DATABASE}`);
  base.pathname = `/${DATABASE}`;
  process.env.DATABASE_URL = base.toString();
  const { runMigrations } = require(path.join(ROOT, "packages/api/dist/db/migrate"));
  const pool = new Pool({ connectionString: base.toString(), max: 2 });
  let api;
  try {
    await runMigrations(pool);
    const key = `sen_${randomBytes(24).toString("hex")}`;
    const { rows } = await pool.query("INSERT INTO services (name, url) VALUES ('Load', 'http://localhost/') RETURNING id");
    await pool.query("INSERT INTO service_api_keys (service_id, name, key_hash, scopes) VALUES ($1, 'load', $2, '{errors:write}')", [rows[0].id, createHash("sha256").update(key).digest("hex")]);
    await pool.query(
      `WITH i AS (INSERT INTO issues (service_id, title, event_count, first_seen_at, last_seen_at)
                  SELECT $1, 'Old ' || n, 200, now() - interval '20 days', now() FROM generate_series(1, 1000) n RETURNING id)
       INSERT INTO error_events (service_id, issue_id, occurred_at, message, stack_trace)
       SELECT $1, i.id, now() - n * interval '2 hours', 'Old error', repeat('    at old (/app/src/old.ts:1:1)' || chr(10), 20) FROM i, generate_series(1, 200) n`,
      [rows[0].id]
    );
    await pool.query("ANALYZE");

    api = spawn(process.execPath, [path.join(ROOT, "packages/api/dist/server.js")], {
      env: { ...process.env, NODE_ENV: "test", PORT: String(PORT), REDIS_URL: redisUrl.toString(), JWT_SECRET: randomBytes(32).toString("hex"), SENTINEL_ADMIN_EMAIL: "load@sentinel.test", SENTINEL_ADMIN_PASSWORD: randomBytes(16).toString("hex") },
      stdio: ["ignore", "ignore", "inherit"],
    });
    const url = `http://127.0.0.1:${PORT}`;
    for (let tries = 0; ; tries++) {
      if (await fetch(`${url}/healthz`).then((response) => response.ok, () => false)) break;
      if (tries > 60) throw new Error("The API did not start");
      await sleep(500);
    }

    const send = async (n) => {
      const body = JSON.stringify(errorNumber(n));
      const started = performance.now();
      const response = await fetch(`${url}/v1/errors`, { method: "POST", headers: { "Content-Type": "application/json", "X-Sentinel-Key": key }, body });
      await response.text();
      return { status: response.status, ms: performance.now() - started };
    };
    // At fixed times, whether or not earlier ones have been answered.
    const begin = performance.now();
    const pending = [];
    for (let n = 0; n < RATE * SECONDS; n++) {
      await sleep(Math.max(0, begin + (n * 1000) / RATE - performance.now()));
      pending.push(send(n));
    }
    const results = await Promise.all(pending);
    const times = results.map(({ ms }) => ms);
    const stored = (await pool.query("SELECT count(*)::int AS n FROM error_events WHERE message LIKE 'Order %' AND issue_id IS NOT NULL")).rows[0].n;
    const accepted = results.filter(({ status }) => status === 201).length;
    const p95 = percentile(times, 0.95);
    console.log(`${results.length} errors in ${((performance.now() - begin) / 1000).toFixed(1)} s, ${accepted} accepted, ${stored} stored with an issue`);
    console.log(`N5: p50 ${percentile(times, 0.5).toFixed(1)} ms, p95 ${p95.toFixed(1)} ms, p99 ${percentile(times, 0.99).toFixed(1)} ms, slowest ${Math.max(...times).toFixed(1)} ms. Target: p95 under ${TARGET_MS} ms`);
    if (accepted !== results.length || stored !== results.length || p95 >= TARGET_MS) throw new Error("N5 missed");
  } finally {
    if (api && api.exitCode === null) {
      api.kill();
      await once(api, "exit");
    }
    await pool.end();
    await admin.query(`DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`);
    await admin.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
