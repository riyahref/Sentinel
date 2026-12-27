import http from "http";
import path from "path";
import { AddressInfo } from "net";
import { apiStatsKey, enqueueJob, moveToDeadLetters } from "@sentinel/platform";
import { runMigrations } from "../../../../api/src/db/migrate";
import { pool } from "../../config/db";
import { logger } from "../../config/logger";
import { redis } from "../../config/redis";
import { sendHeartbeat } from "../heartbeat";
import { SelfAlerts } from "../selfAlerts";
import { measureSignals } from "../signals";

const MINUTE = 60_000;
let alerts: SelfAlerts;

beforeAll(async () => {
  logger.level = "silent";
  await runMigrations(pool, path.resolve(__dirname, "../../../../api/src/db/migrations"));
});
beforeEach(async () => {
  await pool.query("TRUNCATE services, jobs, audit_log, ai_spend CASCADE");
  await redis.flushdb();
  alerts = new SelfAlerts();
});
afterAll(async () => {
  redis.disconnect();
  await pool.end();
});

/** Evaluates as if `afterMs` had passed since the test began. */
const evaluate = async (afterMs = 0) => alerts.update(await measureSignals(await alerts.lastDeadAlert()), Date.now() + afterMs);
const sent = async () =>
  (await pool.query("SELECT payload->>'name' AS name, payload->>'state' AS state FROM jobs WHERE payload->>'event' = 'self_alert' ORDER BY created_at")).rows
    .map(({ name, state }) => `${name} ${state}`);
const addServices = (count: number, options = "") =>
  pool.query(`INSERT INTO services (name, url${options && ", check_interval_seconds"}) SELECT 's', 'http://localhost/'${options && `, ${options}`} FROM generate_series(1, $1) RETURNING id`, [count]);

it("a healthy installation sends nothing", async () => {
  await addServices(3);
  await pool.query("INSERT INTO check_schedules (service_id, next_check_at) SELECT id, now() + interval '10 seconds' FROM services");
  await evaluate();
  await evaluate(10 * MINUTE);
  expect(await sent()).toEqual([]);
});

it("late checks alert after 5 minutes, and their end is announced", async () => {
  await addServices(3);
  await pool.query("INSERT INTO check_schedules (service_id, next_check_at) SELECT id, now() - interval '20 seconds' FROM services");
  await evaluate();
  await evaluate(4 * MINUTE);
  expect(await sent()).toEqual([]);
  await evaluate(5 * MINUTE);
  await evaluate(6 * MINUTE);
  expect(await sent()).toEqual(["Late checks firing"]);
  await pool.query("UPDATE check_schedules SET next_check_at = now() + interval '1 minute'");
  await evaluate(7 * MINUTE);
  expect(await sent()).toEqual(["Late checks firing", "Late checks resolved"]);
});

it.each([
  ["requests", 81, 100, true],
  ["tokens", 5, 170_000, true],
  ["neither", 80, 150_000, false],
])("warns before the AI quota is used up: %s", async (_limit, requests, tokens, alerts) => {
  await pool.query(
    `INSERT INTO ai_spend (day, purpose, ref_id, attempt, reserved_requests, reserved_tokens, spent_requests, spent_tokens, settled_at)
     VALUES (current_date, 'investigation', gen_random_uuid(), 1, 1, 1, $1, $2, now())`,
    [requests, tokens]
  );
  await evaluate();
  expect(await sent()).toEqual(alerts ? ["AI quota firing"] : []);
});

it("a short delay in between starts the 5 minutes again", async () => {
  await addServices(1);
  await pool.query("INSERT INTO check_schedules (service_id, next_check_at) SELECT id, now() - interval '20 seconds' FROM services");
  await evaluate();
  await pool.query("UPDATE check_schedules SET next_check_at = now() + interval '1 minute'");
  await evaluate(3 * MINUTE);
  await pool.query("UPDATE check_schedules SET next_check_at = now() - interval '20 seconds'");
  await evaluate(6 * MINUTE);
  expect(await sent()).toEqual([]);
});

it.each(["never read", "read, but not finished"])("an old stream message alerts: %s", async (kind) => {
  await redis.xgroup("CREATE", "checks:raw", "worker-group", "0", "MKSTREAM");
  await redis.xadd("checks:raw", `${Date.now() - 3 * MINUTE}-0`, "payload", "{}");
  if (kind !== "never read") {
    await redis.xreadgroup("GROUP", "worker-group", "x", "COUNT", 1, "STREAMS", "checks:raw", ">");
  }
  await evaluate();
  expect(await sent()).toEqual(["Messages waiting firing"]);
  await redis.del("checks:raw");
  await evaluate();
  expect(await sent()).toEqual(["Messages waiting firing", "Messages waiting resolved"]);
});

it("a stream over half of its limit alerts", async () => {
  await redis.eval("for i = 1, 50001 do redis.call('XADD', KEYS[1], '*', 'a', 'b') end", 1, "errors:raw");
  await evaluate();
  expect(await sent()).toEqual(["Stream filling up firing"]);
});

it("new dead letters and dead jobs alert once each time", async () => {
  await enqueueJob(pool, { queue: "notifications", payload: { event: "opened" } });
  await pool.query("UPDATE jobs SET status = 'dead', finished_at = now()");
  await evaluate();
  await evaluate();
  expect(await sent()).toEqual(["Failed for good firing"]);
  // Not again before 10 minutes have passed, so a flood stays one message.
  await moveToDeadLetters(redis, { stream: "checks:raw", group: "worker-group", id: "1-1", payload: "x", error: "x", deliveries: 1 });
  await evaluate();
  expect(await sent()).toHaveLength(1);
  await evaluate(11 * MINUTE);
  expect(await sent()).toEqual(["Failed for good firing", "Failed for good firing"]);
});

it("a self-alert that can't be delivered causes no further one", async () => {
  await enqueueJob(pool, { queue: "notifications", payload: { event: "self_alert", name: "Late checks", state: "firing" } });
  await pool.query("UPDATE jobs SET status = 'dead', finished_at = now()");
  await evaluate();
  expect(await sent()).toEqual(["Late checks firing"]);
});

it("slow notifications alert, sent or still waiting", async () => {
  await addServices(1);
  await pool.query(
    `WITH r AS (INSERT INTO alert_rules (service_id, type) SELECT id, 'consecutive_failures' FROM services RETURNING id, service_id),
          i AS (INSERT INTO incidents (service_id, rule_id, summary) SELECT service_id, id, 'x' FROM r RETURNING id)
     INSERT INTO notification_deliveries (incident_id, channel, event_key, created_at) SELECT id, 'slack', 'opened', now() - interval '2 minutes' FROM i`
  );
  await evaluate();
  expect(await sent()).toEqual(["Slow notifications firing"]);
  await pool.query("UPDATE notification_deliveries SET status = 'sent', sent_at = created_at + interval '1 second'");
  await evaluate();
  expect(await sent()).toEqual(["Slow notifications firing", "Slow notifications resolved"]);
});

it("API errors above 1 percent alert, single ones don't", async () => {
  const minute = Math.floor(Date.now() / MINUTE);
  await redis.hset(apiStatsKey(minute - 1), { requests: 100, errors: 4 });
  await evaluate();
  expect(await sent()).toEqual([]);
  await redis.hset(apiStatsKey(minute - 2), { requests: 400, errors: 3 });
  await evaluate();
  expect(await sent()).toEqual(["API errors firing"]);
  await redis.hset(apiStatsKey(minute - 2), { requests: 4000 });
  await evaluate();
  expect(await sent()).toEqual(["API errors firing", "API errors resolved"]);
});

it("an old backup alerts, but only where backups are made", async () => {
  await evaluate();
  expect(await sent()).toEqual([]);
  await pool.query("INSERT INTO audit_log (at, actor_type, action, target_type, target_id) VALUES (now() - interval '27 hours', 'system', 'backup.completed', 'backup', 'x')");
  await evaluate();
  expect(await sent()).toEqual(["Backup overdue firing"]);
  await pool.query("INSERT INTO audit_log (actor_type, action, target_type, target_id) VALUES ('system', 'backup.completed', 'backup', 'y')");
  await evaluate();
  expect(await sent()).toEqual(["Backup overdue firing", "Backup overdue resolved"]);
});

it("another worker that takes over continues where the first one stopped", async () => {
  await redis.xgroup("CREATE", "checks:raw", "worker-group", "0", "MKSTREAM");
  await redis.xadd("checks:raw", `${Date.now() - 3 * MINUTE}-0`, "payload", "{}");
  await evaluate();
  alerts = new SelfAlerts();
  await alerts.load();
  await evaluate();
  expect(await sent()).toEqual(["Messages waiting firing"]);
  await redis.del("checks:raw");
  await evaluate();
  expect(await sent()).toEqual(["Messages waiting firing", "Messages waiting resolved"]);
});

describe("Heartbeat", () => {
  let pings = 0;
  const monitor = http.createServer((_req, res) => {
    pings++;
    res.writeHead(200).end();
  });
  let url: string;
  beforeAll(async () => {
    await new Promise<void>((resolve) => monitor.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(monitor.address() as AddressInfo).port}/ping/secret-part`;
  });
  beforeEach(() => void (pings = 0));
  afterAll(() => void monitor.close());

  const addCheck = (agoSeconds: number) =>
    pool.query("INSERT INTO checks (service_id, checked_at, latency_ms, success) SELECT id, now() - $1 * interval '1 second', 1, false FROM services", [agoSeconds]);

  it("is sent while checks arrive, also when they fail", async () => {
    await sendHeartbeat(url);
    expect(pings).toBe(1);
    await addServices(1, "30");
    await addCheck(20);
    await sendHeartbeat(url);
    expect(pings).toBe(2);
  });

  it("stops when no check arrives any more", async () => {
    await addServices(1, "30");
    await pool.query("UPDATE services SET created_at = now() - interval '1 day'");
    await sendHeartbeat(url);
    await addCheck(200);
    await sendHeartbeat(url);
    expect(pings).toBe(0);
  });

  it("stops when a notification is due for 5 minutes, but not when a retry is planned", async () => {
    await enqueueJob(pool, { queue: "notifications", payload: {} });
    await pool.query("UPDATE jobs SET run_at = now() + interval '10 minutes', created_at = now() - interval '1 hour'");
    await sendHeartbeat(url);
    expect(pings).toBe(1);
    await pool.query("UPDATE jobs SET run_at = now() - interval '6 minutes'");
    await sendHeartbeat(url);
    expect(pings).toBe(1);
  });

  it("does nothing without a URL, and survives a monitor that is down without showing the URL", async () => {
    await sendHeartbeat(undefined);
    const logged = jest.spyOn(logger, "warn");
    await sendHeartbeat("http://127.0.0.1:1/ping/secret-part");
    expect(logged).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logged.mock.calls)).not.toContain("secret-part");
    logged.mockRestore();
  });
});
