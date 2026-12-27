"use strict";

/**
 * Measures how many checks 1, 2 and 4 workers store in a second and what limits them, then sends one worker
 * more than it can handle, and finally runs real collectors against a local server.
 *
 *   npm run test:load -- [--skip-build] [--runs 3] [--seconds 15]
 *
 * Needs `npm run build`. Everything runs in containers of its own, and the only address that is ever checked
 * is a server in one of them. Takes about 6 minutes, because each number of workers is measured several times.
 */

const { exec } = require("child_process");
const path = require("path");
const { promisify } = require("util");
const Redis = require("ioredis");
const { Pool } = require("pg");
const { Servers, describeMachine, docker, percentile, sleep, until } = require("./lib/loadServers");

const ROOT = path.resolve(__dirname, "..");
const option = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? fallback : Number(process.argv[at + 1]);
};
const RUNS = option("runs", 3);
const SECONDS = option("seconds", 15);
const WORKERS = [1, 2, 4];
const SERVICES = 200;
const STREAM = "checks:raw";
const GROUP = "worker-group";

const failures = [];
function verify(what, value, isGood) {
  console.log(`${isGood ? "ok  " : "FAIL"} ${what}: ${value}`);
  if (!isGood) failures.push(what);
}
const median = (values) => percentile(values, 0.5);

const servers = new Servers();
let pool;
let redis;

async function reset(services = SERVICES, interval = 30) {
  await redis.flushdb();
  await pool.query("TRUNCATE services, jobs CASCADE");
  await redis.xgroup("CREATE", STREAM, GROUP, "0", "MKSTREAM");
  // A rule for each, as in use. The checks are good, so this measures storing and not alerting.
  const { rows } = await pool.query(
    `WITH s AS (INSERT INTO services (name, url, check_interval_seconds, timeout_ms, created_at)
                SELECT 'load ' || n, 'http://target:8080/' || n, $2, 2000, now() FROM generate_series(1, $1::int) n RETURNING id),
          r AS (INSERT INTO alert_rules (service_id, type, config) SELECT id, 'consecutive_failures', '{"count": 3}' FROM s)
     SELECT id FROM s`, [services, interval]
  );
  await pool.query("CHECKPOINT");
  return rows.map(({ id }) => id);
}

async function send(checks) {
  for (let at = 0; at < checks.length; at += 1000) {
    const pipeline = redis.pipeline();
    // Trimmed like the collector does.
    for (const check of checks.slice(at, at + 1000)) pipeline.xadd(STREAM, "MAXLEN", "~", 100_000, "*", "payload", JSON.stringify(check));
    for (const [error] of await pipeline.exec()) if (error) throw error;
  }
}
const checkOf = (serviceId, at) => ({ serviceId, checkedAt: new Date(at).toISOString(), statusCode: 200, latencyMs: Math.floor(5 + Math.random() * 300), success: true, errorMessage: null, errorCode: null });

/** Not yet handled: unread, and read but not acknowledged. */
async function backlog() {
  const [fields] = await redis.xinfo("GROUPS", STREAM);
  const value = (name) => Number(fields[fields.indexOf(name) + 1]);
  return value("lag") + value("pending");
}

function startMany(image, count, env = {}) {
  const settings = { ...servers.inside, WEEKLY_TEST_MESSAGE: "false", HEARTBEAT_URL: "", MONITOR_ALLOWED_PRIVATE_CIDRS: "10.0.0.0/8,172.16.0.0/12,192.168.0.0/16", ...env };
  const flags = Object.entries(settings).flatMap(([name, value]) => ["-e", `${name}=${value}`]);
  return Array.from({ length: count }, (_, n) => servers.container(`${image}-${n + 1}`, ["--memory", "256m", ...flags, `sentinel-load/${image}:test`]));
}

/** CPU time that a container has used, in seconds. */
const cpuSeconds = (name) => Number(/usage_usec (\d+)/.exec(docker("exec", name, "cat", "/sys/fs/cgroup/cpu.stat"))[1]) / 1e6;

/** What the connections of the workers wait for, sampled while `during` runs. */
async function observe(names, during) {
  const waits = new Map();
  let samples = 0;
  let busy = true;
  const cpuBefore = names.map(cpuSeconds);
  const started = performance.now();
  const sampling = (async () => {
    while (busy) {
      const { rows } = await pool.query(
        `SELECT CASE WHEN state = 'active' THEN coalesce(wait_event_type || ':' || wait_event, 'running') ELSE 'waiting for the worker' END AS what, count(*)::int AS n
         FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND state IN ('active', 'idle in transaction') GROUP BY 1`
      );
      samples++;
      for (const { what, n } of rows) waits.set(what, (waits.get(what) ?? 0) + n);
      await sleep(100);
    }
  })();
  const result = await during();
  busy = false;
  await sampling;
  const seconds = (performance.now() - started) / 1000;
  const cpu = Object.fromEntries(names.map((name, n) => [name.replace(/^sentinel-load-\d+-/, ""), (cpuSeconds(name) - cpuBefore[n]) / seconds]));
  const top = [...waits].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([what, n]) => `${what} ${(n / samples).toFixed(2)}`);
  return { result, cpu, waits: top.join(", ") };
}
const cpuText = (cpu) => {
  const workers = Object.entries(cpu).filter(([name]) => name.startsWith("worker")).map(([, cores]) => cores);
  return `CPU in cores: each worker ${median(workers).toFixed(2)}, Postgres ${cpu.postgres.toFixed(2)}, Redis ${cpu.redis.toFixed(2)}`;
};

const countChecks = async () => (await pool.query("SELECT count(*)::int AS n FROM checks")).rows[0].n;

async function measureWorkers() {
  console.log(`\n1. Checks stored per second, with a full stream and ${SERVICES} services. ${RUNS} runs of ${SECONDS} s each`);
  const rates = new Map(WORKERS.map((count) => [count, []]));
  for (let run = 0; run < RUNS; run++) {
    // In another order each time, so that a slow moment doesn't always hit the same number of workers.
    for (const count of WORKERS.map((_, n) => WORKERS[(n + run) % WORKERS.length])) {
      const ids = await reset();
      const start = Date.now() - 5 * 60_000;
      await send(Array.from({ length: 60_000 }, (_, n) => checkOf(ids[n % SERVICES], start + Math.floor(n / SERVICES) * 900 + (n % SERVICES))));
      const workers = startMany("worker", count);
      await until("all workers", async () => (await redis.xinfo("CONSUMERS", STREAM, GROUP)).filter((consumer) => consumer[3] > 0).length === count);
      await sleep(2000);
      const { result, cpu, waits } = await observe([...workers, servers.postgres, servers.redis], async () => {
        const [before, at] = [await countChecks(), performance.now()];
        await sleep(SECONDS * 1000);
        return ((await countChecks()) - before) / ((performance.now() - at) / 1000);
      });
      if ((await backlog()) === 0) throw new Error("The stream ran empty, so this number is too low. Send more checks");
      servers.remove(...workers);
      rates.get(count).push(result);
      console.log(`     ${count} worker(s), run ${run + 1}: ${result.toFixed(0)}/s. ${cpuText(cpu)}. Connections by what they do: ${waits}`);
    }
  }
  const one = median(rates.get(1));
  for (const [count, values] of rates) {
    console.log(`     ${count} worker(s): median ${median(values).toFixed(0)}/s, from ${Math.min(...values).toFixed(0)} to ${Math.max(...values).toFixed(0)}, ${(median(values) / one).toFixed(2)} times one worker`);
  }
  return one;
}

async function sendAtRate(ids, rate, seconds, onSecond) {
  const begin = performance.now();
  const beginDate = Date.now();
  let sent = 0;
  for (let second = 0; performance.now() - begin < seconds * 1000; ) {
    const due = Math.floor(((performance.now() - begin) / 1000) * rate);
    // Dated when it was due, so two checks of a service never have the same time.
    if (due > sent) await send(Array.from({ length: due - sent }, () => checkOf(ids[sent % ids.length], beginDate + (sent++ / rate) * 1000)));
    if ((performance.now() - begin) / 1000 > second) await onSecond?.(second++);
    await sleep(10);
  }
  return sent;
}

const delays = async (since) => {
  const { rows } = await pool.query(
    "SELECT percentile_disc(ARRAY[0.5, 0.95, 1]) WITHIN GROUP (ORDER BY extract(epoch FROM created_at - checked_at) * 1000) AS ms FROM checks WHERE checked_at >= $1", [since]
  );
  return rows[0].ms.map((ms) => `${Number(ms).toFixed(0)} ms`).join(", ");
};

/** Everything that was sent is stored once, and the rollups agree. */
async function verifyNothingLost(sent) {
  const { rows } = await pool.query(
    "SELECT (SELECT count(*) FROM checks)::int AS stored, (SELECT sum(total) FROM check_rollups_5m)::int AS rolled_up"
  );
  const { stored, rolled_up: rolledUp } = rows[0];
  verify("sent, stored, in 5-minute rollups", `${sent}, ${stored}, ${rolledUp}`, sent === stored && stored === rolledUp);
  const dead = await redis.xlen(`dlq:${STREAM}`);
  verify("messages given up", dead, dead === 0);
}

async function measureOverload(capacity) {
  const ids = await reset();
  const [worker] = startMany("worker", 1);
  await sleep(3000);
  const normal = Math.round(capacity * 0.5);
  console.log(`\n2. One worker at half its capacity, ${normal}/s for 10 s, then at twice its capacity for 20 s`);
  let since = new Date();
  let sent = await sendAtRate(ids, normal, 10);
  await until("an empty stream", async () => (await backlog()) === 0);
  console.log(`     at ${normal}/s, from the end of a check until it is stored: p50, p95, slowest: ${await delays(since)}`);

  since = new Date();
  const seen = [];
  const rate = Math.round(capacity * 2);
  const { result, cpu } = await observe([worker, servers.postgres, servers.redis], () =>
    sendAtRate(ids, rate, 20, async (second) => { if (second % 4 === 0) seen.push(await backlog()); }));
  sent += result;
  const peak = await backlog();
  const ended = Date.now();
  await until("the backlog to drain", async () => (await backlog()) === 0, 180);
  console.log(`     at ${rate}/s: backlog every 4 s ${seen.join(", ")}, at the end ${peak}. ${cpuText(cpu)}`);
  console.log(`     drained in ${((Date.now() - ended) / 1000).toFixed(0)} s after the load stopped. Delay p50, p95, slowest: ${await delays(since)}`);
  verify("the backlog grew and drained", `${peak} to 0`, peak > capacity * 5);
  await verifyNothingLost(sent);
  servers.remove(worker);
}

async function measureCollectors() {
  console.log("\n3. Collectors, 2 workers and a local server that answers after 10 ms: 1,500 services, each due every 5 s");
  servers.container("target", ["-v", `${path.join(__dirname, "lib/loadTarget.js").replace(/\\/g, "/")}:/loadTarget.js:ro`, "sentinel-load/collector:test"], "node", "/loadTarget.js");
  for (const count of [1, 2]) {
    await reset(1500, 5);
    await pool.query("INSERT INTO check_schedules (service_id, next_check_at) SELECT id, now() + random() * interval '5 seconds' FROM services");
    const workers = startMany("worker", 2);
    const collectors = startMany("collector", count);
    await sleep(5000);
    const [before, since, at] = [await countChecks(), new Date(), performance.now()];
    await sleep(SECONDS * 1000);
    const rate = ((await countChecks()) - before) / ((performance.now() - at) / 1000);
    const waiting = await backlog();
    const late = (await pool.query("SELECT percentile_disc(0.95) WITHIN GROUP (ORDER BY greatest(0, extract(epoch FROM now() - next_check_at))) AS s FROM check_schedules")).rows[0].s;
    const good = (await pool.query("SELECT count(*) FILTER (WHERE NOT success)::int AS bad FROM checks")).rows[0].bad;
    console.log(`     ${count} collector(s): ${rate.toFixed(0)}/s of 300/s due. Backlog of the workers ${waiting}. Overdue checks, p95: ${Number(late).toFixed(1)} s. Stored after p50, p95, slowest: ${await delays(since)}`);
    verify("failed checks", good, good === 0);
    // Collectors first, so every result still has a reader.
    await Promise.all(collectors.map((name) => promisify(exec)(`docker stop ${name}`)));
    await until("an empty stream", async () => (await backlog()) === 0);
    await verifyNothingLost(await redis.xlen(STREAM));
    servers.remove(...workers, ...collectors);
  }
}

async function main() {
  if (!process.argv.includes("--skip-build")) {
    await Promise.all(["worker", "collector"].map((name) =>
      promisify(exec)(`docker build -q -f packages/${name}/Dockerfile -t sentinel-load/${name}:test .`, { cwd: ROOT, maxBuffer: 1e8 })));
  }
  try {
    await servers.start();
    console.log(describeMachine());
    console.log(`Each worker and collector has a 256 MB limit. Checks are sent from this machine to Redis`);
    process.env.DATABASE_URL = servers.databaseUrl;
    pool = new Pool({ connectionString: servers.databaseUrl });
    redis = new Redis(servers.redisUrl);
    const { logger } = require(path.join(ROOT, "packages/api/dist/config/logger"));
    logger.level = "silent";
    await require(path.join(ROOT, "packages/api/dist/db/migrate")).runMigrations(pool);
    const capacity = await measureWorkers();
    await measureOverload(capacity);
    await measureCollectors();
  } finally {
    redis?.disconnect();
    await pool?.end();
    servers.stop();
  }
  console.log(failures.length === 0 ? "\nPASSED" : `\nFAILED: ${failures.join("; ")}`);
  process.exitCode = failures.length === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
