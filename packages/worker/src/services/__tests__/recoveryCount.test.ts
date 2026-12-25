import path from "path";
import { runMigrations } from "../../../../api/src/db/migrate";
import { pool } from "../../config/db";
import { logger } from "../../config/logger";
import { redis } from "../../config/redis";
import { evaluateRulesForService } from "../alertService";
import { ingestCheck } from "../ingestionService";

let serviceId: string;
const start = Date.now() - 300_000;

beforeAll(async () => {
  logger.level = "silent";
  redis.disconnect();
  await runMigrations(pool, path.resolve(__dirname, "../../../../api/src/db/migrations"));
});

beforeEach(async () => {
  await pool.query("TRUNCATE services, jobs CASCADE");
  const { rows } = await pool.query("INSERT INTO services (name, url) VALUES ('s', 'http://localhost/') RETURNING id");
  serviceId = rows[0].id;
});

afterAll(() => pool.end());

const addRule = (type: string, config: object, recoveryCount: number) =>
  pool.query("INSERT INTO alert_rules (service_id, type, config, recovery_count) VALUES ($1, $2, $3, $4)", [
    serviceId, type, JSON.stringify(config), recoveryCount,
  ]);

/** Check number `at`, one per second. */
const check = (at: number, success: boolean, latencyMs = 5) =>
  ingestCheck({ serviceId, checkedAt: new Date(start + at * 1000).toISOString(), latencyMs, success });

async function incidents() {
  const { rows } = await pool.query("SELECT resolution, healthy_streak AS streak FROM incidents ORDER BY opened_at");
  return rows;
}
const OPEN = (streak: number) => ({ resolution: null, streak });

it("resolves only after enough healthy checks in a row", async () => {
  await addRule("consecutive_failures", { count: 2 }, 3);
  for (const [at, ok] of [false, false, true, true, false, true, true].entries()) await check(at, ok);
  expect(await incidents()).toEqual([OPEN(2)]);
  await check(7, true);
  expect(await incidents()).toEqual([{ resolution: "recovered", streak: 3 }]);
});

it("a single failure between healthy checks starts the count again, although it doesn't break the rule", async () => {
  await addRule("consecutive_failures", { count: 3 }, 2);
  for (const [at, ok] of [false, false, false, true, false].entries()) await check(at, ok);
  expect(await incidents()).toEqual([OPEN(0)]);
});

it("evaluating the same check again doesn't count twice", async () => {
  await addRule("consecutive_failures", { count: 1 }, 2);
  await check(0, false);
  await check(1, true);
  await evaluateRulesForService(serviceId);
  await evaluateRulesForService(serviceId);
  expect(await incidents()).toEqual([OPEN(1)]);
});

it("late results neither resolve an incident nor count towards recovery", async () => {
  await addRule("consecutive_failures", { count: 1 }, 1);
  await check(10, false);
  await check(3, true);
  await check(4, true);
  expect(await incidents()).toEqual([OPEN(0)]);
  await check(11, true);
  expect(await incidents()).toEqual([{ resolution: "recovered", streak: 1 }]);
});

it("latency rules need a full window of successful checks and ignore failed ones", async () => {
  await addRule("latency_p95_threshold", { thresholdMs: 100, sampleWindow: 5 }, 1);
  await check(0, false, 9000);
  for (let at = 1; at <= 4; at++) await check(at, true, 500);
  expect(await incidents()).toEqual([]);
  await check(5, true, 500);
  expect(await incidents()).toEqual([OPEN(0)]);
  // Failures are quick here, and must not look like a recovery.
  for (let at = 6; at <= 12; at++) await check(at, false, 1);
  expect(await incidents()).toEqual([OPEN(0)]);
  for (let at = 13; at <= 17; at++) await check(at, true, 5);
  expect(await incidents()).toEqual([{ resolution: "recovered", streak: 1 }]);
});

it("error rules count evaluations at least 30 seconds apart, because they don't depend on checks", async () => {
  await addRule("error_rate_threshold", { maxErrors: 1, windowSeconds: 60 }, 2);
  await pool.query(
    "INSERT INTO error_events (service_id, message, occurred_at) SELECT $1, 'x', now() FROM generate_series(1, 2)", [serviceId]
  );
  await evaluateRulesForService(serviceId);
  await pool.query("DELETE FROM error_events");
  for (let n = 0; n < 3; n++) await evaluateRulesForService(serviceId);
  expect(await incidents()).toEqual([OPEN(1)]);
  await pool.query("UPDATE incidents SET last_evaluated_check_at = now() - interval '31 seconds'");
  await evaluateRulesForService(serviceId);
  expect(await incidents()).toEqual([{ resolution: "recovered", streak: 2 }]);
});

it("keeps the rule as it was, and a timeline", async () => {
  await addRule("consecutive_failures", { count: 1 }, 1);
  await check(0, false);
  await pool.query(`UPDATE alert_rules SET config = '{"count": 9}'`);
  await check(1, true);
  const { rows } = await pool.query("SELECT rule_snapshot FROM incidents");
  expect(rows[0].rule_snapshot).toEqual({ type: "consecutive_failures", config: { count: 1 }, recoveryCount: 1 });
  const events = await pool.query("SELECT type, actor_type, detail FROM incident_events ORDER BY id");
  expect(events.rows).toEqual([
    { type: "opened", actor_type: "system", detail: { summary: expect.stringContaining("consecutive_failures") } },
    { type: "resolved", actor_type: "system", detail: { resolution: "recovered" } },
  ]);
});

it("several workers send one resolved message", async () => {
  for (let n = 0; n < 10; n++) await addRule("consecutive_failures", { count: 1 }, 1);
  await check(0, false);
  await pool.query("INSERT INTO checks (service_id, checked_at, latency_ms, success) VALUES ($1, now(), 5, true)", [serviceId]);
  await Promise.all(Array.from({ length: 8 }, () => evaluateRulesForService(serviceId)));
  const { rows } = await pool.query(
    "SELECT payload->>'event' AS event, count(*)::int AS n FROM jobs WHERE queue = 'notifications' GROUP BY 1 ORDER BY 1"
  );
  expect(rows).toEqual([{ event: "opened", n: 10 }, { event: "resolved", n: 10 }]);
});
