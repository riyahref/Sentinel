import path from "path";
import { PoisonMessageError } from "@sentinel/platform";
import { runMigrations } from "../../../../api/src/db/migrate";
import { pool } from "../../config/db";
import { logger } from "../../config/logger";
import { redis } from "../../config/redis";
import * as repo from "../../repositories/alertRulesRepository";
import { ingestCheck } from "../ingestionService";

let serviceId: string;

beforeAll(async () => {
  logger.level = "silent";
  redis.disconnect();
  await runMigrations(pool, path.resolve(__dirname, "../../../../api/src/db/migrations"));
});

beforeEach(async () => {
  await pool.query("TRUNCATE services, jobs CASCADE");
  const { rows } = await pool.query("INSERT INTO services (name, url) VALUES ('s', 'http://localhost/') RETURNING id");
  serviceId = rows[0].id;
  await pool.query("INSERT INTO alert_rules (service_id, type, config) VALUES ($1, 'consecutive_failures', '{\"count\": 1}')", [serviceId]);
});

afterEach(() => jest.restoreAllMocks());
afterAll(() => pool.end());

const failure = (agoMs = 1000) => ({
  serviceId, checkedAt: new Date(Date.now() - agoMs).toISOString(), latencyMs: 5, success: false,
  errorMessage: "Request failed (ENOTFOUND)", errorCode: "ENOTFOUND",
});

async function counts() {
  const { rows } = await pool.query(
    `SELECT (SELECT count(*) FROM checks)::int AS checks, (SELECT count(*) FROM incidents)::int AS incidents,
            (SELECT count(*) FROM incident_events)::int AS events, (SELECT count(*) FROM jobs WHERE queue = 'notifications')::int AS jobs,
            (SELECT count(*) FROM notification_deliveries)::int AS deliveries`
  );
  return rows[0];
}

it("stores the check, its incident, the timeline and the notification together", async () => {
  expect(await ingestCheck(failure())).toEqual({
    stored: true, incidents: [{ incidentId: expect.any(String), serviceId, status: "open" }],
  });
  expect(await counts()).toEqual({ checks: 1, incidents: 1, events: 1, jobs: 1, deliveries: 1 });
  const { rows } = await pool.query("SELECT error_code FROM checks");
  expect(rows).toEqual([{ error_code: "ENOTFOUND" }]);
});

it("changes nothing for a repeated delivery", async () => {
  const check = failure();
  await ingestCheck(check);
  expect(await ingestCheck(check)).toEqual({ stored: false, incidents: [] });
  expect(await counts()).toEqual({ checks: 1, incidents: 1, events: 1, jobs: 1, deliveries: 1 });
});

it("stores nothing when the notification can't be created", async () => {
  await pool.query("ALTER TABLE jobs ADD CONSTRAINT broken CHECK (false) NOT VALID");
  const lost = Object.assign(new Error("Connection terminated"), { code: "57P01" });
  jest.spyOn(repo, "getOpenIncident").mockRejectedValueOnce(lost);
  await expect(ingestCheck(failure())).rejects.toBe(lost);
  expect(await counts()).toEqual({ checks: 0, incidents: 0, events: 0, jobs: 0, deliveries: 0 });

  // A failure that belongs to one rule undoes that rule's incident only.
  await ingestCheck(failure());
  await pool.query("ALTER TABLE jobs DROP CONSTRAINT broken");
  expect(await counts()).toEqual({ checks: 1, incidents: 0, events: 0, jobs: 0, deliveries: 0 });
});

it("ignores a check of a deleted service", async () => {
  await pool.query("DELETE FROM services");
  expect(await ingestCheck(failure())).toEqual({ stored: false, incidents: [] });
});

it("stores a check older than 10 minutes without alerting", async () => {
  expect(await ingestCheck(failure(11 * 60_000))).toEqual({ stored: true, incidents: [] });
});

it("refuses a check past the retention period", async () => {
  await expect(ingestCheck(failure(36 * 86_400_000))).rejects.toThrow(PoisonMessageError);
  expect((await counts()).checks).toBe(0);
});

it("still accepts error events while a check is being stored", async () => {
  const client = await pool.connect();
  await client.query("BEGIN");
  await repo.lockService(client, serviceId);
  const insert = pool.query("INSERT INTO error_events (service_id, occurred_at, message) VALUES ($1, now(), 'x')", [serviceId]);
  await expect(insert).resolves.toBeTruthy();
  await client.query("ROLLBACK");
  client.release();
});
