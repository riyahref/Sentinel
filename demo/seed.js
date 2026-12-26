"use strict";

/**
 * Fills the empty database of the demo. Everything that the API accepts goes through the API, so it is checked,
 * grouped and recorded as usual. Only the past, which no API can create, is written to the tables directly.
 */

const Redis = require("ioredis");
const { Client } = require("pg");
const { ERRORS, RUNBOOKS, SERVICES } = require("./data");

const API = "http://api:3000";
const { DATABASE_URL, DEMO_PASSWORD, REDIS_URL } = process.env;
const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const HISTORY_DAYS = 31;
const now = Date.now();
const db = new Client({ connectionString: DATABASE_URL });
const redis = new Redis(REDIS_URL);
let token;

async function call(method, path, body, headers = { Authorization: `Bearer ${token}` }) {
  const response = await fetch(API + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body && JSON.stringify(body) });
  const text = await response.text();
  if (response.status === 429) {
    // The limits of the API are meant for people. This is the Redis of the demo, so nobody else is counted in it.
    const counters = await redis.keys("ratelimit:*");
    if (counters.length > 0) await redis.del(counters);
    return call(method, path, body, headers);
  }
  if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}: ${text}`);
  return text && JSON.parse(text);
}

const startOf = ({ daysAgo, minutesAgo }) => now - (daysAgo === undefined ? minutesAgo * MINUTE : daysAgo * DAY);
const iso = (time) => new Date(time).toISOString();

async function addService(service) {
  const { id, apiKey } = await call("POST", "/v1/services", { name: service.name, url: `http://${service.host}.shop.demo${service.path}`, checkIntervalSeconds: service.interval });
  service.id = id;
  service.apiKey = apiKey;
  for (const rule of service.rules) await call("POST", `/v1/services/${id}/alert-rules`, { ...rule, recoveryCount: 2 });
  const { rows } = await db.query("SELECT id FROM alert_rules WHERE service_id = $1 ORDER BY created_at", [id]);
  service.ruleIds = rows.map((row) => row.id);
  const age = service.ageDays ?? 90;
  await db.query("UPDATE services SET created_at = $2, updated_at = $2 WHERE id = $1", [id, iso(now - age * DAY)]);
  await db.query("UPDATE alert_rules SET created_at = $2, updated_at = $2 WHERE service_id = $1", [id, iso(now - age * DAY)]);
}

/** One check per interval, with a slower midday, single failures, and the outages. */
async function addChecks(service) {
  const outages = service.outages.filter((outage) => !outage.onlyErrors);
  const periods = outages.map((outage) => ({ from: startOf(outage), to: outage.minutes ? startOf(outage) + outage.minutes * MINUTE : now + MINUTE, ...outage }));
  const first = now - Math.min(service.ageDays ?? HISTORY_DAYS, HISTORY_DAYS) * DAY;
  const pause = service.pause ? [startOf(service.pause), startOf(service.pause) + service.pause.days * DAY] : [0, 0];
  await db.query(
    `INSERT INTO checks (service_id, checked_at, status_code, latency_ms, success, error_message, error_code)
     SELECT $1, t,
            CASE WHEN o.failed THEN o.status WHEN blip THEN 503 ELSE 200 END,
            CASE WHEN o.failed AND o.status IS NULL THEN 5000
                 ELSE greatest(5, coalesce(o.slow_ms, CASE WHEN t >= $11 THEN $5::int ELSE $6::int END) * (0.8 + 0.35 * random()) * CASE WHEN random() < 0.008 THEN 2.2 ELSE 1 END
                      * (1 + 0.18 * sin((extract(epoch FROM t) % 86400) / 86400 * 2 * pi() - 1.9))) END::int,
            NOT (coalesce(o.failed, false) OR blip),
            CASE WHEN o.failed THEN o.message WHEN blip THEN 'Expected 200, got 503' END,
            CASE WHEN o.failed THEN o.code END
     FROM (SELECT t, random() < $7 AS blip FROM generate_series($2::timestamptz, $3::timestamptz, $4 * interval '1 second') t) times
     LEFT JOIN jsonb_to_recordset($8) AS o (since timestamptz, until timestamptz, failed boolean, status int, code text, message text, slow_ms int)
       ON t >= o.since AND t < o.until
     WHERE NOT (t >= $9 AND t < $10)`,
    [
      service.id, iso(first), iso(now - 2000), service.interval, service.latency, service.before ?? service.latency, service.blips,
      JSON.stringify(periods.map(({ from, to, failure, slowMs }) => ({ since: iso(from), until: iso(to), failed: Boolean(failure), ...failure, slow_ms: slowMs ?? null }))),
      iso(pause[0]), iso(pause[1]), iso(now - (service.slowForHours ?? 0) * 60 * MINUTE),
    ]
  );
}

async function addIncidents(service, adminId) {
  for (const outage of service.outages) {
    const index = outage.rule ?? 0;
    const rule = service.rules[index];
    const start = startOf(outage);
    // The rule needs some checks before it notices.
    const delay = rule.type === "consecutive_failures" ? (rule.config.count - 1) * service.interval * 1000 : 4 * MINUTE;
    const opened = start + delay + 1500;
    const resolved = outage.minutes ? start + outage.minutes * MINUTE + service.interval * 1000 + 1500 : null;
    const acknowledged = outage.acknowledged ? opened + outage.acknowledged * MINUTE : null;
    const { rows } = await db.query(
      `INSERT INTO incidents (service_id, rule_id, opened_at, resolved_at, summary, created_at, updated_at, acknowledged_at, acknowledged_by, resolution, rule_snapshot,
                              last_evaluated_check_at, confirmed_category, confirmed_cause, confirmed_by, confirmed_at)
       VALUES ($1, $2, $3::timestamptz, $4::timestamptz, $5, $3, coalesce($4, $3), $6, $7, $8, $9, $3, $10, $11, $12, $13) RETURNING id`,
      [
        service.id, service.ruleIds[index], iso(opened), resolved && iso(resolved), `Service '${service.name}' breached rule '${rule.type}' (${JSON.stringify(rule.config)})`,
        acknowledged && iso(acknowledged), acknowledged && adminId, resolved && "recovered", JSON.stringify({ ...rule, recoveryCount: 2 }),
        outage.cause?.[0] ?? null, outage.cause?.[1] ?? null, outage.cause ? adminId : null, outage.cause ? iso(resolved + 20 * MINUTE) : null,
      ]
    );
    const [{ id }] = rows;
    const event = (type, time, actor = null, detail = {}) =>
      db.query("INSERT INTO incident_events (incident_id, at, type, actor_type, actor_id, detail) VALUES ($1, $2, $3, $4, $5, $6)", [id, iso(time), type, actor ? "user" : "system", actor, JSON.stringify(detail)]);
    const delivery = (key, time) =>
      outage.undelivered
        ? db.query("INSERT INTO notification_deliveries (incident_id, channel, event_key, status, attempts, last_error, created_at) VALUES ($1, 'slack', $2, 'failed', 8, 'Slack answered 500', $3)", [id, key, iso(time)])
        : db.query("INSERT INTO notification_deliveries (incident_id, channel, event_key, status, attempts, sent_at, created_at) VALUES ($1, 'slack', $2, 'sent', 1, $4, $3)", [id, key, iso(time), iso(time + 1200)]);
    await event("opened", opened);
    await delivery("opened", opened);
    if (acknowledged) await event("acknowledged", acknowledged, adminId);
    if (resolved) {
      await event("resolved", resolved, null, { resolution: "recovered" });
      await delivery("resolved", resolved);
    }
  }
}

async function addDeploys(service) {
  if (!service.deploys) return;
  const { key } = await call("POST", `/v1/services/${service.id}/api-keys`, { name: "deploy script", scopes: ["deploys:write"] });
  for (const deploy of service.deploys) {
    await call("POST", "/v1/deploys", { version: deploy.version, summary: deploy.summary, deployedAt: iso(startOf(deploy)) }, { "X-Sentinel-Key": key });
  }
}

async function addErrors({ host, type, message, stack, route, release, from, to, events, status }) {
  const { apiKey } = SERVICES.find((service) => service.host === host);
  let issueId;
  for (let n = 0; n < events; n++) {
    const minutesAgo = from - ((from - to) * n) / (events - 1);
    const event = await call(
      "POST", "/v1/errors",
      { message, stackTrace: `${type}: ${message}\n${stack}`, errorType: type, route, release, occurredAt: iso(now - minutesAgo * MINUTE) },
      { "X-Sentinel-Key": apiKey }
    );
    issueId = event.issueId;
  }
  if (status) await call("PATCH", `/v1/issues/${issueId}`, { status });
}

async function main() {
  await db.connect();
  const login = await call("POST", "/v1/auth/login", { email: "admin@demo.example", password: DEMO_PASSWORD }, {});
  token = login.accessToken;
  await call("POST", "/v1/users", { email: "viewer@demo.example", password: DEMO_PASSWORD, role: "viewer" });

  for (const service of SERVICES) await addService(service);
  const idOf = (host) => SERVICES.find((service) => service.host === host).id;
  for (const service of SERVICES.filter(({ dependsOn }) => dependsOn)) {
    await call("PUT", `/v1/services/${service.id}/dependencies`, { dependsOn: service.dependsOn.map(idOf) });
  }
  for (const { title, text, services, ruleTypes } of RUNBOOKS) {
    await call("POST", "/v1/runbooks", { title, bodyMd: text, ruleTypes, serviceIds: services.map(idOf) });
  }
  for (const service of SERVICES) await addDeploys(service);
  for (const error of ERRORS) await addErrors(error);
  console.log("Added 12 services with rules, deploys, errors and runbooks.");

  // In order of time, as real checks are stored.
  for (const service of SERVICES) await addChecks(service);
  for (const service of SERVICES) await addIncidents(service, login.user.id);
  // Not all at the same moment.
  await db.query("UPDATE check_schedules SET next_check_at = now() + random() * interval '20 seconds'");
  await db.query("ANALYZE");
  const { rows } = await db.query("SELECT count(*)::int AS checks FROM checks");
  console.log(`Added 30 days of history with ${rows[0].checks} checks.`);
  await db.end();

  const { backfillRollups } = require("/app/packages/worker/dist/services/rollups");
  const { days } = await backfillRollups();
  console.log(`Verified ${days} days.`);
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
