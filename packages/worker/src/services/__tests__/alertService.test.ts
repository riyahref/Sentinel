import path from "path";
import { NOTIFICATIONS_STREAM_NAME } from "@sentinel/shared";
import { runMigrations } from "../../../../api/src/db/migrate";
import { pool } from "../../config/db";
import { logger } from "../../config/logger";
import { redis } from "../../config/redis";
import * as repo from "../../repositories/alertRulesRepository";
import { evaluateRulesForService } from "../alertService";

let serviceId: string;
let ruleIds: string[];

beforeAll(async () => {
  logger.level = "silent";
  await runMigrations(pool, path.resolve(__dirname, "../../../../api/src/db/migrations"));
});

beforeEach(async () => {
  await pool.query("TRUNCATE services CASCADE");
  await redis.flushdb();
  const service = await pool.query("INSERT INTO services (name, url) VALUES ('s', 'http://localhost/') RETURNING id");
  serviceId = service.rows[0].id;
  const rules = await pool.query(
    `INSERT INTO alert_rules (service_id, type, config)
     SELECT $1, 'consecutive_failures', '{"count": 1}' FROM generate_series(1, 2) RETURNING id`,
    [serviceId]
  );
  ruleIds = rules.rows.map((row) => row.id);
  await pool.query("INSERT INTO checks (service_id, checked_at, latency_ms, success) VALUES ($1, now(), 5, false)", [
    serviceId,
  ]);
});

afterEach(() => jest.restoreAllMocks());

afterAll(async () => {
  redis.disconnect();
  await pool.end();
});

async function addRule(type: string, config: unknown): Promise<string> {
  const { rows } = await pool.query(
    "INSERT INTO alert_rules (service_id, type, config) VALUES ($1, $2, $3) RETURNING id",
    [serviceId, type, JSON.stringify(config)]
  );
  return rows[0].id;
}

async function rulesWithOpenIncident(): Promise<string[]> {
  const { rows } = await pool.query("SELECT rule_id FROM incidents WHERE resolved_at IS NULL");
  return rows.map((row) => row.rule_id).sort();
}

describe("Stored rules with a bad config (E6)", () => {
  it.each([
    ["consecutive_failures", { count: "abc" }],
    ["consecutive_failures", { count: -1 }],
    ["latency_p95_threshold", { thresholdMs: "fast" }],
    ["latency_p95_threshold", { thresholdMs: 1, sampleWindow: "abc" }],
    ["error_rate_threshold", { maxErrors: 1, windowSeconds: "abc" }],
    ["error_rate_threshold", { maxErrors: 1, windowSeconds: 1e30 }],
  ])("skips %s with %j and still evaluates the others", async (type, config) => {
    await pool.query("DELETE FROM alert_rules");
    const bad = await addRule(type, config);
    const good = await addRule("consecutive_failures", { count: 1 });
    const warnings = jest.spyOn(logger, "warn");

    await evaluateRulesForService(serviceId);

    expect(await rulesWithOpenIncident()).toEqual([good]);
    expect(warnings).toHaveBeenCalledWith(expect.objectContaining({ ruleId: bad }), expect.any(String));
  });

  it("leaves the open incident of a skipped rule alone", async () => {
    await pool.query("DELETE FROM alert_rules");
    const bad = await addRule("consecutive_failures", { count: "abc" });
    await repo.createIncident(serviceId, bad, "opened earlier");
    await evaluateRulesForService(serviceId);
    expect(await rulesWithOpenIncident()).toEqual([bad]);
  });

  it("goes on with the next rule when evaluating one fails", async () => {
    jest.spyOn(repo, "getOpenIncident").mockRejectedValueOnce(new Error("query failed"));
    await evaluateRulesForService(serviceId);
    expect(await rulesWithOpenIncident()).toHaveLength(1);
  });
});

describe("Stored rules that break the new limits but still make sense", () => {
  it.each([
    ["missing fields use the defaults", "consecutive_failures", {}, 3],
    ["a count above the API limit", "consecutive_failures", { count: 25 }, 25],
    ["a sample window stored as text", "latency_p95_threshold", { thresholdMs: 1, sampleWindow: "3" }, 1],
  ])("keep running: %s", async (_name, type, config, failuresNeeded) => {
    await pool.query("DELETE FROM alert_rules");
    await pool.query("DELETE FROM checks");
    const rule = await addRule(type, config);
    for (let n = 1; n <= failuresNeeded; n++) {
      expect(await rulesWithOpenIncident()).toEqual([]);
      await pool.query(
        "INSERT INTO checks (service_id, checked_at, latency_ms, success) VALUES ($1, now() - $2 * interval '1 second', 5, false)",
        [serviceId, 100 - n]
      );
      await evaluateRulesForService(serviceId);
    }
    expect(await rulesWithOpenIncident()).toEqual([rule]);
  });
});

describe("Opening an incident another worker already opened", () => {
  it("returns null instead of failing", async () => {
    expect(await repo.createIncident(serviceId, ruleIds[0], "first")).toMatchObject({ rule_id: ruleIds[0] });
    expect(await repo.createIncident(serviceId, ruleIds[0], "second")).toBeNull();
  });

  it("sends no notification for it and still evaluates the other rules", async () => {
    await repo.createIncident(serviceId, ruleIds[0], "opened by another worker");
    // The other worker's insert lands after this worker's read, so the read finds nothing.
    jest.spyOn(repo, "getOpenIncident").mockResolvedValue(null);
    const errors = jest.spyOn(logger, "error");

    await evaluateRulesForService(serviceId);

    expect(errors).not.toHaveBeenCalled();
    const { rows } = await pool.query("SELECT rule_id FROM incidents WHERE resolved_at IS NULL");
    expect(rows.map((row) => row.rule_id).sort()).toEqual([...ruleIds].sort());
    const [[, fields], ...others] = await redis.xrange(NOTIFICATIONS_STREAM_NAME, "-", "+");
    expect(others).toHaveLength(0);
    expect(JSON.parse(fields[1])).toMatchObject({ event: "incident_opened", ruleId: ruleIds[1] });
  });
});

describe("Recovery", () => {
  it("resolves an error-rate incident once the errors are out of the window, and announces both", async () => {
    await pool.query("DELETE FROM alert_rules");
    const rule = await addRule("error_rate_threshold", { maxErrors: 1, windowSeconds: 60 });
    await pool.query(
      "INSERT INTO error_events (service_id, message, occurred_at) SELECT $1, 'failed', now() FROM generate_series(1, 3)",
      [serviceId]
    );
    await evaluateRulesForService(serviceId);
    expect(await rulesWithOpenIncident()).toEqual([rule]);

    await pool.query("UPDATE error_events SET occurred_at = now() - interval '2 minutes'");
    await evaluateRulesForService(serviceId);
    expect(await rulesWithOpenIncident()).toEqual([]);

    const sent = await redis.xrange(NOTIFICATIONS_STREAM_NAME, "-", "+");
    expect(sent.map(([, [, payload]]) => JSON.parse(payload))).toEqual([
      expect.objectContaining({ event: "incident_opened", ruleId: rule, serviceId, serviceName: "s" }),
      expect.objectContaining({ event: "incident_resolved", ruleId: rule, serviceId, serviceName: "s" }),
    ]);
  });
});
