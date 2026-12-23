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
