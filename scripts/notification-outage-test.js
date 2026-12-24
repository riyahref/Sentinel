"use strict";

/**
 * The acceptance run for notifications: a channel outage of 10 real minutes with the real waits.
 * The regular tests shorten the waits. Usage: node scripts/notification-outage-test.js [minutes]
 *
 * Needs `npm run test:infra:up` and `npm run build`. Sends nothing to Slack: the webhook is a server here.
 */

const { spawn } = require("child_process");
const http = require("http");
const path = require("path");
const { Pool } = require("pg");
const guard = require("../test-support/guard");
const { DEFAULT_DATABASE_URL, DEFAULT_REDIS_URL } = require("../test-support/defaults");

const OUTAGE_MS = Number(process.argv[2] || 10) * 60_000;
const root = path.resolve(__dirname, "..");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const base = guard.assertTestDatabaseUrl(DEFAULT_DATABASE_URL);
  const redisUrl = guard.assertTestRedisUrl(DEFAULT_REDIS_URL);
  redisUrl.pathname = "/15";
  base.pathname = "/postgres";
  const admin = new Pool({ connectionString: base.toString(), max: 1 });
  const { rows } = await admin.query("SELECT current_setting('sentinel.disposable', true) AS marker, current_setting('server_version_num') AS version");
  guard.assertPostgresServer({ marker: rows[0].marker, versionNum: rows[0].version });
  await admin.query("DROP DATABASE IF EXISTS sentinel_test_channel_outage WITH (FORCE)");
  await admin.query("CREATE DATABASE sentinel_test_channel_outage");
  await admin.end();
  base.pathname = "/sentinel_test_channel_outage";
  process.env.DATABASE_URL = base.toString();
  const pool = new Pool({ connectionString: base.toString() });

  const { runMigrations } = require(path.join(root, "packages/api/dist/db/migrate"));
  const { openIncident, resolveIncident } = require(path.join(root, "packages/platform"));
  await runMigrations(pool, path.join(root, "packages/api/src/db/migrations"));

  let down = true;
  let refused = 0;
  const accepted = [];
  const slack = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      if (down) refused++;
      else accepted.push({ at: Date.now(), text: JSON.parse(body).text, body });
      res.writeHead(down ? 503 : 200).end();
    });
  });
  await new Promise((resolve) => slack.listen(0, "127.0.0.1", resolve));

  const notifier = spawn(process.execPath, [path.join(root, "packages/notifier/dist/server.js")], {
    env: { ...process.env, REDIS_URL: redisUrl.toString(), SLACK_WEBHOOK_URL: `http://127.0.0.1:${slack.address().port}/` },
    stdio: ["ignore", "ignore", "inherit"],
  });

  const { rows: services } = await pool.query("INSERT INTO services (name, url) VALUES ('Shop', 'http://localhost/') RETURNING id");
  const incidents = [];
  const open = async () => {
    const rule = await pool.query("INSERT INTO alert_rules (service_id, type) VALUES ($1, 'consecutive_failures') RETURNING id", [services[0].id]);
    incidents.push(await openIncident(pool, {
      serviceId: services[0].id, ruleId: rule.rows[0].id, summary: "x", evaluatedAt: null,
      rule: { type: "consecutive_failures", config: {}, recoveryCount: 1 },
    }));
  };

  try {
    // Incidents throughout the outage. Every third one is over before the channel is back.
    const startedAt = Date.now();
    for (let n = 0; n < 12; n++) {
      await open();
      if (n % 3 === 2) await resolveIncident(pool, incidents[n], "recovered");
      await sleep(Math.max(0, startedAt + ((n + 1) * OUTAGE_MS) / 12 - Date.now()));
    }
    down = false;
    const backAt = Date.now();
    console.log(`Channel was down for ${((backAt - startedAt) / 60_000).toFixed(1)} minutes, ${refused} attempts refused.`);

    let deliveries;
    for (;;) {
      ({ rows: deliveries } = await pool.query("SELECT status, incident_id, event_key, sent_at, attempts FROM notification_deliveries"));
      if (deliveries.every(({ status }) => status !== "pending")) break;
      if (Date.now() - backAt > 65 * 60_000) throw new Error("Some notifications are still waiting");
      await sleep(500);
    }
    const missing = incidents.filter((id) => !accepted.some(({ body }) => body.includes(id)));
    const repeated = incidents.filter((id) => accepted.filter(({ body }) => body.includes(id)).length > 1);
    const last = Math.max(...deliveries.map(({ sent_at: at }) => (at ? at.getTime() : Infinity)));
    console.log(`${deliveries.length} deliveries for ${incidents.length} incidents: ${deliveries.filter(({ status }) => status === "sent").length} sent.`);
    console.log(`Missing: ${missing.length}. Repeated: ${repeated.length}. Most attempts: ${Math.max(...deliveries.map(({ attempts }) => attempts))}.`);
    console.log(`The last one arrived ${((last - backAt) / 1000).toFixed(0)}s after the channel was back.`);
    if (missing.length > 0 || repeated.length > 0 || deliveries.some(({ status }) => status !== "sent")) process.exitCode = 1;
  } finally {
    notifier.kill();
    slack.close();
    await pool.end();
  }
}

main().then(() => console.log(process.exitCode ? "FAILED" : "PASSED"), (error) => {
  console.error(error);
  process.exit(1);
});
