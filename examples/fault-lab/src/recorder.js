"use strict";

/**
 * Runs inside the lab container, started by record.js. Starts Sentinel from its compiled code, plays the
 * given scenarios at the same time, and writes what Sentinel stored about each of them to /recordings.
 */

const { spawn } = require("child_process");
const { createHash, randomBytes } = require("crypto");
const dgram = require("dgram");
const dns = require("dns");
const fs = require("fs");
const { Pool } = require("pg");
const { runMigrations } = require("/repo/packages/api/dist/db/migrate");

const HEALTHY_MS = 22_000;
/** An investigation starts a minute after the incident opened, so it sees this much. */
const AFTER_OPENING_MS = 60_000;
const INCIDENT_TIMEOUT_MS = 120_000;
const TRAFFIC_MS = 2000;
const API = "http://127.0.0.1:3000";
const HOSTS = "/etc/hosts";

const ids = process.argv.slice(2);
const scenarios = [...require("../scenarios/development"), ...require("../scenarios/held-out")].filter(({ id }) => ids.includes(id));
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const children = [];

const adminUrl = process.env.LAB_POSTGRES;
const databaseUrl = (name) => adminUrl.replace(/[^/]+$/, name);
const admin = new Pool({ connectionString: adminUrl, max: 4 });
const sentinelUrl = databaseUrl("sentinel_test_lab");
const sentinel = new Pool({ connectionString: sentinelUrl, max: 8 });
for (const pool of [admin, sentinel]) pool.on("error", () => {});

async function until(what, attempt, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await Promise.resolve().then(attempt).catch(() => undefined);
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await pause(300);
  }
}

function start(command, args, env, log) {
  const child = spawn(command, args, { env: { PATH: process.env.PATH, NODE_PATH: process.env.NODE_PATH, ...env }, stdio: ["ignore", log, log] });
  children.push(child);
  return child;
}

async function startSentinel() {
  await admin.query("CREATE DATABASE sentinel_test_lab");
  await runMigrations(sentinel);
  const log = fs.openSync("/tmp/sentinel.log", "a");
  const env = {
    NODE_ENV: "test", PORT: "3000", DATABASE_URL: sentinelUrl, REDIS_URL: process.env.LAB_REDIS, JWT_SECRET: randomBytes(32).toString("hex"),
    SENTINEL_ADMIN_EMAIL: "lab@sentinel.test", SENTINEL_ADMIN_PASSWORD: randomBytes(16).toString("hex"),
    MONITOR_ALLOWED_PRIVATE_CIDRS: "127.0.0.0/8", MONITOR_MAX_IN_FLIGHT: "200", NODE_EXTRA_CA_CERTS: "/work/ca.crt", WEEKLY_TEST_MESSAGE: "false",
  };
  for (const name of ["api", "collector", "worker"]) start("node", [`/repo/packages/${name}/dist/server.js`], env, log);
  await until("the API", async () => (await fetch(`${API}/healthz`)).ok);
}

// All changes of /etc/hosts happen here, one after another.
let hosts = Promise.resolve();
const changeHosts = (change) => (hosts = hosts.then(() => fs.writeFileSync(HOSTS, change(fs.readFileSync(HOSTS, "utf8")))));

/**
 * Answers "no such name" to everything, like a real DNS server after a record was removed. Docker's own would
 * ask a server outside, which this network can't reach. Names that exist are all in /etc/hosts.
 */
async function startNameServer() {
  for (const url of [adminUrl, process.env.LAB_REDIS]) {
    const { hostname } = new URL(url);
    const { address } = await dns.promises.lookup(hostname);
    await changeHosts((text) => `${text.trimEnd()}\n${address} ${hostname}\n`);
  }
  const server = dgram.createSocket("udp4");
  server.on("message", (query, { address, port }) => {
    const answer = Buffer.from(query);
    answer.writeUInt16BE(0x8583, 2);
    server.send(answer, port, address);
  });
  await new Promise((resolve) => server.bind(53, "127.0.0.53", resolve));
  fs.writeFileSync("/etc/resolv.conf", "nameserver 127.0.0.53\n");
}

let lastAddress = 0;

async function createDatabase(id, { databaseOptions, smallDisk }) {
  const name = `shop_${id}`;
  const password = randomBytes(12).toString("hex");
  await admin.query(`CREATE ROLE ${name} LOGIN PASSWORD '${password}'`);
  await admin.query(`CREATE DATABASE ${name} OWNER ${name}`);
  const owner = new Pool({ connectionString: databaseUrl(name), max: 2 });
  owner.on("error", () => {});
  if (smallDisk) await admin.query("CREATE TABLESPACE small LOCATION '/small'");
  await owner.query(`SET ROLE ${name}; CREATE TABLE products (id SERIAL PRIMARY KEY, name TEXT NOT NULL, price NUMERIC NOT NULL);
    INSERT INTO products (name, price) SELECT 'p' || n, n FROM generate_series(1, 50) n; RESET ROLE;
    CREATE TABLE orders (id SERIAL PRIMARY KEY, note TEXT) ${smallDisk ? "TABLESPACE small" : ""};
    ALTER TABLE orders ALTER COLUMN note SET STORAGE EXTERNAL; ALTER TABLE orders OWNER TO ${name}`);
  const url = new URL(databaseUrl(name));
  url.username = name;
  url.password = password;
  if (databaseOptions) url.searchParams.set("options", databaseOptions);
  return { name, owner, url: url.toString() };
}

/** Starts one service of the lab and registers it with Sentinel, with a key of its own. */
async function addService(id, key, definition, { extra = {}, rules }) {
  const n = ++lastAddress;
  const address = `127.0.${2 + Math.floor(n / 200)}.${1 + (n % 200)}`;
  const host = `${key}.${id}.lab`;
  await changeHosts((text) => `${text.trimEnd()}\n${address} ${host}\n`);
  const tls = definition.tls && `cert-${key}-${id}`;
  const url = tls && !definition.checkedWithoutTls ? `https://${host}:8443/health` : `http://${host}:8080/health`;
  const { rows } = await sentinel.query(
    "INSERT INTO services (name, url, check_interval_seconds, timeout_ms) VALUES ($1, $2, 5, $3) RETURNING id",
    [definition.name, url, definition.timeoutMs ?? 2000]
  );
  const serviceId = rows[0].id;
  await sentinel.query("INSERT INTO check_schedules (service_id) VALUES ($1)", [serviceId]);
  const apiKey = randomBytes(24).toString("hex");
  await sentinel.query("INSERT INTO service_api_keys (service_id, name, key_hash, scopes) VALUES ($1, 'lab', $2, '{errors:write,deploys:write}')", [
    serviceId, createHash("sha256").update(apiKey).digest("hex"),
  ]);
  for (const [type, config] of rules) await sentinel.query("INSERT INTO alert_rules (service_id, type, config, recovery_count) VALUES ($1, $2, $3, 2)", [serviceId, type, config]);
  const shop = { sentinelUrl: API, apiKey, address, release: definition.release, health: definition.health, routes: definition.routes, tls, ...extra, ...definition.settings };
  const command = `ulimit -n ${definition.openFiles ?? 4096}; exec node /app/src/shop.js`;
  start("sh", ["-c", command], { SHOP: JSON.stringify(shop), SDK_DIR: "/repo/packages/sentinel-sdk", NODE_EXTRA_CA_CERTS: "/work/ca.crt" }, fs.openSync(`/tmp/${key}-${id}.log`, "a"));
  const base = `http://${address}:8080`;
  await until(`${key} of ${id}`, async () => (await fetch(`${base}/lab`, { method: "POST", body: "{}" })).ok);
  return {
    serviceId, apiKey, base, host, routes: Object.keys(definition.routes ?? {}),
    change: (body) => fetch(`${base}/lab`, { method: "POST", body: JSON.stringify(body) }).then((response) => response.text()),
  };
}

async function post(path, apiKey, body) {
  const response = await fetch(`${API}${path}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Sentinel-Key": apiKey }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`${path} answered ${response.status}: ${await response.text()}`);
}

const RULES = {
  checks: ["consecutive_failures", { count: 3 }],
  errors: ["error_rate_threshold", { maxErrors: 5, windowSeconds: 60 }],
  latency: ["latency_p95_threshold", { thresholdMs: 500, sampleWindow: 5 }],
};

async function play(scenario) {
  const { id } = scenario;
  const cleanups = [];
  const dependencies = {};
  const database = scenario.shop.database && (await createDatabase(id, scenario.shop));
  for (const [n, definition] of (scenario.dependencies ?? []).entries()) {
    dependencies[definition.name] = await addService(id, `dep${n || ""}`, definition, { rules: [RULES.checks] });
  }
  const [first] = Object.values(dependencies);
  const extra = {
    ...(database && { DATABASE_URL: database.url }),
    ...(first && { PAYMENTS_URL: scenario.shop.callOverTls ? `https://${first.host}:8443` : `http://${first.host}:8080` }),
  };
  for (const name of scenario.names ?? []) {
    const address = new URL(first.base).hostname;
    await changeHosts((text) => `${text.trimEnd()}\n${address} ${name}\n`);
  }
  if (scenario.shop.settings?.UPLOAD_DIR) fs.mkdirSync(scenario.shop.settings.UPLOAD_DIR, { recursive: true });
  const shop = await addService(id, "shop", scenario.shop, { extra, rules: [RULES[scenario.watch]] });
  const all = [shop.serviceId, ...Object.values(dependencies).map(({ serviceId }) => serviceId)];

  for (const { serviceId } of Object.values(dependencies)) await sentinel.query("INSERT INTO service_dependencies VALUES ($1, $2)", [shop.serviceId, serviceId]);
  for (const { title, bodyMd } of scenario.runbooks ?? []) {
    const { rows } = await sentinel.query("INSERT INTO runbooks (title, body_md) VALUES ($1, $2) RETURNING id", [title, bodyMd]);
    await sentinel.query("INSERT INTO runbook_services VALUES ($1, $2)", [rows[0].id, shop.serviceId]);
  }
  // Spread over the past, through the API like any late event.
  for (const { message, stackTrace, count, days } of scenario.old ?? []) {
    for (let n = 0; n < count; n++) {
      const occurredAt = new Date(Date.now() - 600_000 - (n / count) * days * 86_400_000).toISOString();
      await post("/v1/errors", shop.apiKey, { message, stackTrace, occurredAt, errorType: "Error" });
    }
  }

  const traffic = setInterval(() => {
    for (const route of shop.routes) fetch(shop.base + route).then((response) => response.text()).catch(() => {});
  }, TRAFFIC_MS);
  cleanups.push(() => clearInterval(traffic));

  try {
    await pause(HEALTHY_MS);
    const { rows: early } = await sentinel.query("SELECT 1 FROM incidents WHERE service_id = ANY($1)", [all]);
    if (early.length > 0) throw new Error("An incident opened before the fault");

    const faultAt = Date.now();
    for (const { on, minutesBefore, version, summary } of scenario.deploys ?? []) {
      const deployedAt = new Date(faultAt - minutesBefore * 60_000).toISOString();
      await post("/v1/deploys", (on ? dependencies[on] : shop).apiKey, { version, summary, deployedAt });
    }
    for (const step of scenario.fault) {
      if (step.shop) await shop.change(step.shop);
      else if (step.dependency) await dependencies[step.dependency].change({ ...step.state, ...(step.stop && { stop: true }), ...(step.settings && { settings: step.settings }) });
      else if (step.waitSeconds) await pause(step.waitSeconds * 1000);
      else if (step.sql) await database.owner.query(step.sql.replaceAll("{role}", database.name).replaceAll("{database}", database.name));
      else if (step.removeName) {
        const name = step.removeName === "shop" ? shop.host : step.removeName;
        await changeHosts((text) => text.split("\n").filter((line) => !line.endsWith(` ${name}`)).join("\n"));
      } else if (step.holdLock) {
        const client = await database.owner.connect();
        await client.query(`BEGIN; LOCK TABLE ${step.holdLock} IN ACCESS EXCLUSIVE MODE`);
        cleanups.push(() => client.release(true));
      } else if (step.disconnectDatabase) {
        const disconnect = () => admin.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = $1", [database.name]).catch(() => {});
        await disconnect();
        if (step.disconnectDatabase === "repeatedly") {
          const timer = setInterval(disconnect, 150);
          cleanups.push(() => clearInterval(timer));
        }
      } else if (step.fillDisk) {
        const file = fs.openSync(`${step.fillDisk}/other-program`, "a");
        try {
          for (;;) fs.writeSync(file, Buffer.alloc(4096, 1));
        } catch (error) {
          if (error.code !== "ENOSPC") throw error;
        }
        fs.closeSync(file);
      } else if (step.fillDatabaseDisk) {
        await database.owner.query("CREATE TABLE other_program (x TEXT) TABLESPACE small");
        await database.owner.query("ALTER TABLE other_program ALTER COLUMN x SET STORAGE EXTERNAL");
        await until("a full disk", () => database.owner.query("INSERT INTO other_program SELECT repeat('x', 100000)").then(() => false, () => true));
      } else throw new Error(`Unknown step: ${JSON.stringify(step)}`);
    }

    const incident = await until("the incident", async () => (await sentinel.query("SELECT id, opened_at FROM incidents WHERE service_id = $1", [shop.serviceId])).rows[0], INCIDENT_TIMEOUT_MS);
    await pause(incident.opened_at.getTime() + AFTER_OPENING_MS - Date.now());
    return await save(scenario, shop.serviceId, all, incident);
  } finally {
    for (const cleanup of cleanups) cleanup();
    await database?.owner.end().catch(() => {});
  }
}

/** Times become milliseconds relative to the opening of the incident. Long texts that repeat are stored once. */
async function save(scenario, serviceId, all, incident) {
  const zero = incident.opened_at.getTime();
  const texts = [];
  const intern = (text) => {
    if (text === null || text.length < 40) return text;
    const known = texts.indexOf(text);
    return { text: known >= 0 ? known : texts.push(text) - 1 };
  };
  const rows = async (sql, ...values) =>
    (await sentinel.query(sql, values)).rows.map((row) =>
      Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value instanceof Date ? { ms: value.getTime() - zero } : value]))
    );
  const recording = {
    id: scenario.id,
    recordedAt: new Date().toISOString(),
    incidentId: incident.id,
    serviceId,
    records: {
      services: await rows("SELECT id, name, url, check_interval_seconds, expected_status_code, timeout_ms, created_at FROM services WHERE id = ANY($1) ORDER BY created_at", all),
      service_dependencies: await rows("SELECT * FROM service_dependencies WHERE service_id = ANY($1)", all),
      alert_rules: await rows("SELECT id, service_id, type, config, enabled, recovery_count FROM alert_rules WHERE service_id = ANY($1)", all),
      incidents: await rows("SELECT id, service_id, rule_id, opened_at, resolved_at, resolution, summary, rule_snapshot FROM incidents WHERE service_id = ANY($1) ORDER BY opened_at", all),
      checks: await rows("SELECT service_id, checked_at, status_code, latency_ms, success, error_message, error_code FROM checks WHERE service_id = ANY($1) ORDER BY checked_at", all),
      issues: await rows("SELECT id, service_id, title, culprit, status, event_count::int AS event_count, first_seen_at, last_seen_at FROM issues WHERE service_id = ANY($1) ORDER BY first_seen_at", all),
      error_events: (await rows("SELECT service_id, issue_id, occurred_at, route, message, stack_trace, release, error_type FROM error_events WHERE service_id = ANY($1) ORDER BY occurred_at", all)).map(
        (row) => ({ ...row, message: intern(row.message), stack_trace: intern(row.stack_trace) })
      ),
      deploys: await rows("SELECT service_id, version, summary, deployed_at FROM deploys WHERE service_id = ANY($1) ORDER BY deployed_at", all),
      runbooks: await rows("SELECT r.id, r.title, r.body_md, r.rule_types, r.version FROM runbooks r JOIN runbook_services s ON s.runbook_id = r.id WHERE s.service_id = ANY($1)", all),
      runbook_services: await rows("SELECT * FROM runbook_services WHERE service_id = ANY($1)", all),
    },
    texts,
  };
  const lines = Object.entries(recording.records).map(([table, list]) => `    ${JSON.stringify(table)}: [${list.map((row) => `\n      ${JSON.stringify(row)}`).join(",")}${list.length ? "\n    " : ""}]`);
  const { records: _records, texts: _texts, ...head } = recording;
  const json = `{\n${Object.entries(head).map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(",\n")},\n  "records": {\n${lines.join(",\n")}\n  },\n  "texts": ${JSON.stringify(texts, null, 2).replace(/\n/g, "\n  ")}\n}\n`;
  JSON.parse(json);
  fs.writeFileSync(`/recordings/${scenario.id}.json`, json);
  return `${recording.records.checks.length} checks, ${recording.records.error_events.length} errors, ${recording.records.issues.length} issues, ${recording.records.incidents.length} incidents`;
}

async function main() {
  await startNameServer();
  await startSentinel();
  let failed = false;
  await Promise.all(
    scenarios.map(async (scenario) => {
      try {
        console.log(`${scenario.id}: ${await play(scenario)}`);
      } catch (error) {
        failed = true;
        console.log(`${scenario.id}: FAILED ${error.stack}`);
      }
    })
  );
  for (const child of children) child.kill("SIGKILL");
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
