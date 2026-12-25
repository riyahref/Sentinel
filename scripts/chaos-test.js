"use strict";

/**
 * Kills workers at random moments and proves that no check is lost or counted twice, while 3 collectors
 * share the schedule. Then measures how late checks start (N1) and how fast alerts arrive (N2).
 *
 *   node scripts/chaos-test.js [--kills 100] [--seed <number>]
 *
 * Needs `npm run test:infra:up` and `npm run build`. Uses the compiled processes and a database of its
 * own. Sends nothing to Slack: the webhook is a server in this script.
 */

const { spawn } = require("child_process");
const { once } = require("events");
const http = require("http");
const path = require("path");
const Redis = require("ioredis");
const { Pool } = require("pg");
const guard = require("../test-support/guard");
const { DEFAULT_DATABASE_URL, DEFAULT_REDIS_URL } = require("../test-support/defaults");

const ROOT = path.resolve(__dirname, "..");
const DATABASE = "sentinel_test_chaos";
const STEPS = ["read", "insert", "commit", "ack"];
const option = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? fallback : Number(process.argv[at + 1]);
};
const KILLS = option("kills", 100);
const SEED = option("seed", Date.now() % 1_000_000);

// Repeatable with --seed, as far as the timing of processes allows.
let state = SEED;
const random = () => {
  state = (state * 1664525 + 1013904223) % 4294967296;
  return state / 4294967296;
};
const pick = (list) => list[Math.floor(random() * list.length)];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const percentile = (values, share) => [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * share) - 1)];

const failures = [];
function verify(what, actual, isGood) {
  console.log(`${isGood ? "ok  " : "FAIL"} ${what}: ${actual}`);
  if (!isGood) failures.push(what);
}

let pool;
let redis;
let env;
const children = new Set();

function start(name, script, extra = {}) {
  const child = spawn(process.execPath, [path.join(ROOT, script)], {
    env: { ...env, ...extra },
    stdio: ["ignore", "ignore", "pipe"],
  });
  children.add(child);
  child.stderr.on("data", (data) => process.stderr.write(`[${name}] ${data}`));
  child.on("exit", () => children.delete(child));
  return child;
}

async function stopAll(processes) {
  await Promise.all(processes.map((child) => (child.exitCode === null && child.signalCode === null ? (child.kill("SIGKILL"), once(child, "exit")) : null)));
}

async function prepare() {
  const base = guard.assertTestDatabaseUrl(DEFAULT_DATABASE_URL);
  const redisUrl = guard.assertTestRedisUrl(DEFAULT_REDIS_URL);
  redisUrl.pathname = "/14";
  base.pathname = "/postgres";
  const admin = new Pool({ connectionString: base.toString(), max: 1 });
  const { rows } = await admin.query("SELECT current_setting('sentinel.disposable', true) AS marker, current_setting('server_version_num') AS version");
  guard.assertPostgresServer({ marker: rows[0].marker, versionNum: rows[0].version });
  await admin.query(`DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${DATABASE}`);
  await admin.end();
  base.pathname = `/${DATABASE}`;
  process.env.DATABASE_URL = base.toString();
  env = {
    ...process.env, REDIS_URL: redisUrl.toString(), MONITOR_ALLOWED_PRIVATE_CIDRS: "127.0.0.0/8",
    WEEKLY_TEST_MESSAGE: "false", HEARTBEAT_URL: "", CHAOS_COMPILED: "1", NODE_ENV: "test",
  };
  pool = new Pool({ connectionString: base.toString() });
  redis = new Redis(redisUrl.toString());
  const { runMigrations } = require(path.join(ROOT, "packages/api/dist/db/migrate"));
  const { logger } = require(path.join(ROOT, "packages/api/dist/config/logger"));
  logger.level = "silent";
  await runMigrations(pool, path.join(ROOT, "packages/api/src/db/migrations"));
  // Records which scheduled time each claim took, in this throwaway database only.
  await pool.query(`
    CREATE TABLE claims (service_id UUID, due_at TIMESTAMPTZ, claimed_by TEXT, process INTEGER);
    CREATE FUNCTION record_claim() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      INSERT INTO claims VALUES (NEW.service_id, OLD.next_check_at, NEW.last_claimed_by, pg_backend_pid()); RETURN NEW; END $$;
    CREATE TRIGGER record_claim AFTER UPDATE OF last_claimed_at ON check_schedules FOR EACH ROW EXECUTE FUNCTION record_claim();`);
}

async function reset() {
  await pool.query("TRUNCATE services, jobs, audit_log CASCADE");
  await redis.flushdb();
}

/** A server whose paths fail or work as `isDown(path)` says. Remembers when each path was asked. */
async function startTarget(isDown) {
  const requests = new Map();
  const server = http.createServer((req, res) => {
    requests.set(req.url, [...(requests.get(req.url) ?? []), Date.now()]);
    res.writeHead(isDown(req.url) ? 500 : 200).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, requests, base: `http://127.0.0.1:${server.address().port}` };
}

async function addServices(base, count, interval, withRule, prefix) {
  await pool.query(
    `WITH s AS (
       INSERT INTO services (name, url, check_interval_seconds, timeout_ms)
       SELECT $5 || n, $1 || '/' || $5 || n, $2, 2000 FROM generate_series(1, $3) n RETURNING id, name
     ), schedules AS (
       INSERT INTO check_schedules (service_id, next_check_at) SELECT id, now() + random() * $2 * interval '1 second' FROM s
     )
     INSERT INTO alert_rules (service_id, type, config, recovery_count)
     SELECT id, 'consecutive_failures', '{"count": 1}', 1 FROM s WHERE $4`,
    [base, interval, count, withRule, prefix]
  );
}

const startCollectors = () =>
  [0, 1, 2].map((n) => start(`collector-${n}`, "packages/collector/dist/server.js", { METRICS_PORT: String(19200 + n) }));

/** p95 of all collectors, as the upper end of its histogram bucket. */
async function startDelayP95() {
  const buckets = new Map();
  for (const n of [0, 1, 2]) {
    const text = await (await fetch(`http://127.0.0.1:${19200 + n}/metrics`)).text();
    for (const [, le, count] of text.matchAll(/sentinel_check_start_delay_seconds_bucket\{le="([^"]+)"\} (\d+)/g)) {
      buckets.set(le, (buckets.get(le) ?? 0) + Number(count));
    }
  }
  const total = buckets.get("+Inf");
  return { total, p95: [...buckets].find(([, count]) => count >= total * 0.95)[0] };
}

async function killWorkers() {
  console.log(`\n${KILLS} kills of 3 workers, with 3 collectors (seed ${SEED})`);
  await reset();
  const startedAt = Date.now();
  // Down for 10 seconds out of 20, so incidents open and resolve all the time.
  const target = await startTarget((url) => (Math.floor((Date.now() - startedAt) / 10_000) + Number(/\d+/.exec(url)[0])) % 2 === 1);
  const INTERVAL = 5;
  await addServices(target.base, 100, INTERVAL, true, "s");
  const collectors = startCollectors();

  const kills = Object.fromEntries(STEPS.map((step) => [step, 0]));
  let killed = 0;
  let generation = 0;
  const slot = async (n) => {
    let consumer = `worker-${n}`;
    while (killed < KILLS) {
      const step = pick(STEPS);
      const child = start(consumer, "test-support/chaosWorker.js", {
        KILL_STEP: step, KILL_AFTER: String(1 + Math.floor(random() * 15)), CONSUMER: consumer, CLAIM_IDLE_MS: "3000",
      });
      await once(child, "exit");
      killed++;
      kills[step]++;
      // Every fifth worker never returns under its name, so others must take over its messages.
      if (random() < 0.2) consumer = `worker-${n}-${++generation}`;
    }
  };
  await Promise.all([0, 1, 2].map(slot));
  verify("kills", `${killed} ${JSON.stringify(kills)}`, killed >= KILLS && Object.values(kills).every((count) => count > 0));

  // Stop checking first, so no request is under way when the collectors end.
  await pool.query("UPDATE check_schedules SET next_check_at = 'infinity'");
  await sleep(3000);
  const n1 = await startDelayP95();
  const last = [0, 1, 2].map((n) => start(`last-${n}`, "test-support/chaosWorker.js", { CONSUMER: `last-${n}`, CLAIM_IDLE_MS: "3000" }));
  const deadline = Date.now() + 60_000;
  for (;;) {
    const [pending] = await redis.xpending("checks:raw", "worker-group");
    const groups = await redis.xinfo("GROUPS", "checks:raw");
    const [newest] = await redis.xrevrange("checks:raw", "+", "-", "COUNT", 1);
    if (pending === 0 && groups[0][groups[0].indexOf("last-delivered-id") + 1] === newest[0]) break;
    if (Date.now() > deadline) {
      verify("unfinished messages", pending, false);
      break;
    }
    await sleep(200);
  }
  await stopAll([...collectors, ...last]);
  target.server.closeAllConnections();
  target.server.close();

  // The stream keeps what was acknowledged, so it is the complete list of results.
  const key = (serviceId, at) => `${serviceId} ${new Date(at).getTime()}`;
  const sent = (await redis.xrange("checks:raw", "-", "+")).map(([, fields]) => JSON.parse(fields[1]));
  const { rows: stored } = await pool.query("SELECT service_id, checked_at FROM checks");
  const storedKeys = stored.map((row) => key(row.service_id, row.checked_at));
  const lost = sent.filter((check) => !new Set(storedKeys).has(key(check.serviceId, check.checkedAt)));
  verify("lost checks", `${lost.length} of ${sent.length}`, lost.length === 0 && sent.length > 0);
  const sentKeys = new Set(sent.map((check) => key(check.serviceId, check.checkedAt)));
  const doubled = storedKeys.length - new Set(storedKeys).size + storedKeys.filter((stored) => !sentKeys.has(stored)).length;
  verify("doubled checks", doubled, doubled === 0);
  // By bucket, and counted here without the SQL that wrote them.
  const FIVE_MINUTES = 5 * 60_000;
  const perBucket = (rows, time, count) => {
    const totals = new Map();
    for (const row of rows) {
      const bucket = key(row.service_id, Math.floor(new Date(row[time]).getTime() / FIVE_MINUTES) * FIVE_MINUTES);
      totals.set(bucket, (totals.get(bucket) ?? 0) + count(row));
    }
    return totals;
  };
  const fromChecks = perBucket(stored, "checked_at", () => 1);
  const { rows: rollups } = await pool.query("SELECT service_id, bucket, total FROM check_rollups_5m");
  const fromRollups = perBucket(rollups, "bucket", (row) => row.total);
  const wrong = [...new Set([...fromChecks.keys(), ...fromRollups.keys()])].filter((bucket) => fromChecks.get(bucket) !== fromRollups.get(bucket));
  verify("5-minute rollups that differ from the checks", `${wrong.length} of ${fromRollups.size}`, wrong.length === 0 && fromRollups.size > 0);
  verify("dead letters", await redis.xlen("dlq:checks:raw"), (await redis.xlen("dlq:checks:raw")) === 0);

  const made = [...target.requests.values()].reduce((sum, times) => sum + times.length, 0);
  const claims = (await pool.query(
    "SELECT count(*)::int AS all, count(DISTINCT (service_id, due_at))::int AS slots, count(DISTINCT process)::int AS processes FROM claims"
  )).rows[0];
  verify("scheduled checks, claims, requests and results", `${claims.slots}, ${claims.all}, ${made}, ${sent.length}`,
    claims.slots === claims.all && claims.all === made && made === sent.length);
  verify("database connections of collectors that took checks", claims.processes, claims.processes >= 3);

  const { rows } = await pool.query(
    `SELECT (SELECT count(*) FROM incidents)::int AS incidents,
       (SELECT count(*) FROM (SELECT 1 FROM incidents WHERE resolved_at IS NULL GROUP BY rule_id HAVING count(*) > 1) x)::int AS two_open,
       (SELECT count(*) FROM (SELECT 1 FROM incident_events GROUP BY incident_id, type HAVING count(*) > 1) x)::int AS repeated_events,
       (SELECT count(*) FROM incidents i WHERE
          (SELECT count(*) FROM incident_events WHERE incident_id = i.id) <> CASE WHEN resolved_at IS NULL THEN 1 ELSE 2 END
          OR (SELECT count(*) FROM jobs WHERE queue = 'investigations' AND payload->>'incidentId' = i.id::text) <> 1
          OR (SELECT count(*) FROM jobs WHERE queue = 'notifications' AND payload->>'incidentId' = i.id::text) <> CASE WHEN resolved_at IS NULL THEN 1 ELSE 2 END
          OR (SELECT count(*) FROM notification_deliveries WHERE incident_id = i.id) <> CASE WHEN resolved_at IS NULL THEN 1 ELSE 2 END)::int AS inconsistent`
  );
  const [found] = rows;
  verify("incidents", found.incidents, found.incidents > 0);
  verify("rules with two open incidents, repeated events, incidents without their notifications or investigation",
    `${found.two_open}, ${found.repeated_events}, ${found.inconsistent}`, found.two_open + found.repeated_events + found.inconsistent === 0);
  verify("N1 with an interval of 5s, p95 at most", `${n1.p95}s over ${n1.total} checks`, Number(n1.p95) <= 5);
}

async function measureDelays() {
  console.log("\nDelays with 3 collectors, 3 workers and 118 services");
  await reset();
  const down = new Set();
  const target = await startTarget((url) => down.has(url));
  await addServices(target.base, 100, 30, false, "steady");
  await addServices(target.base, 18, 5, true, "alert");
  const accepted = [];
  const slack = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      accepted.push({ at: Date.now(), body });
      res.writeHead(200).end();
    });
  });
  await new Promise((resolve) => slack.listen(0, "127.0.0.1", resolve));

  const processes = [
    ...startCollectors(),
    ...[0, 1, 2].map((n) => start(`worker-${n}`, "packages/worker/dist/server.js", { METRICS_PORT: String(19300 + n) })),
    start("notifier", "packages/notifier/dist/server.js", { METRICS_PORT: "19400", SLACK_WEBHOOK_URL: `http://127.0.0.1:${slack.address().port}/` }),
  ];
  await sleep(8000);
  // One change every 3.5 seconds stays below the limit of 20 messages a minute: 18 outages, then 18 recoveries.
  for (const change of ["add", "delete"]) {
    for (let n = 1; n <= 18; n++) {
      down[change](`/alert${n}`);
      await sleep(3500);
    }
  }
  await sleep(12_000);

  // The check that decided is the one the incident was opened or resolved with: rules count 1 failure and 1 success.
  const { rows } = await pool.query(
    `SELECT i.id, e.type, (
       SELECT CASE WHEN e.type = 'opened' THEN min(checked_at) ELSE min(checked_at) FILTER (WHERE success) END
       FROM checks c WHERE c.service_id = i.service_id AND c.checked_at >= (
         SELECT min(checked_at) FROM checks WHERE service_id = i.service_id AND NOT success)) AS decided_at
     FROM incidents i JOIN incident_events e ON e.incident_id = i.id`
  );
  const delays = rows.map(({ id, type, decided_at: decidedAt }) => {
    const message = accepted.find(({ body }) => body.includes(id) && body.includes(type === "opened" ? "INCIDENT ALERT" : "RECOVERED"));
    return message ? (message.at - decidedAt.getTime()) / 1000 : Infinity;
  });
  verify("notifications", delays.length, delays.length === 36);
  verify("N2, p95 and slowest", `${percentile(delays, 0.95).toFixed(1)}s and ${Math.max(...delays).toFixed(1)}s`, percentile(delays, 0.95) < 30);
  const n1 = await startDelayP95();
  verify("N1, p95 at most", `${n1.p95}s over ${n1.total} checks`, Number(n1.p95) <= 5);
  await stopAll(processes);
  slack.close();
  target.server.closeAllConnections();
  target.server.close();
}

async function main() {
  await prepare();
  try {
    await killWorkers();
    await measureDelays();
  } finally {
    await stopAll([...children]);
    redis.disconnect();
    await pool.end();
  }
  console.log(failures.length === 0 ? "\nPASSED" : `\nFAILED: ${failures.join("; ")}`);
  process.exitCode = failures.length === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
