import request from "supertest";
import { openIncident } from "@sentinel/platform";
import app from "../app";
import { pool } from "../config/db";
import { withTransaction } from "../db/transaction";
import { signInAs } from "./credentials";

// The worker's own code. With require, because its files are outside this package's TypeScript project.
const { evaluateRulesForService } = require("../../../worker/src/services/alertService") as {
  evaluateRulesForService(serviceId: string): Promise<unknown>;
};
const { pool: workerPool } = require("../../../worker/src/config/db") as { pool: typeof pool };
const { redis: workerRedis } = require("../../../worker/src/config/redis") as { redis: { disconnect(): void } };
const { logger: workerLogger } = require("../../../worker/src/config/logger") as { logger: { level: string } };

let admin: Awaited<ReturnType<typeof signInAs>>;
let serviceId: string;
let ruleId: string;

beforeAll(() => {
  workerLogger.level = "silent";
  workerRedis.disconnect();
});

beforeEach(async () => {
  await pool.query("TRUNCATE jobs");
  admin = await signInAs("admin");
  const { rows } = await pool.query("INSERT INTO services (name, url) VALUES ('Shop', 'http://localhost/') RETURNING id");
  serviceId = rows[0].id;
  const created = await create({ type: "consecutive_failures", config: { count: 1 } });
  ruleId = created.body.id;
});

afterAll(() => workerPool.end());

const create = (body: object) => request(app).post(`/v1/services/${serviceId}/alert-rules`).set(admin.headers).send(body);
const change = (body: object) => request(app).patch(`/v1/alert-rules/${ruleId}`).set(admin.headers).send(body);
const remove = () => request(app).delete(`/v1/alert-rules/${ruleId}`).set(admin.headers);
const fail = () =>
  pool.query("INSERT INTO checks (service_id, checked_at, latency_ms, success) VALUES ($1, now(), 5, false)", [serviceId]);
const incidents = async () => (await pool.query("SELECT id, resolved_at, resolution FROM incidents ORDER BY opened_at")).rows;

async function openOne() {
  await fail();
  await evaluateRulesForService(serviceId);
  expect(await incidents()).toHaveLength(1);
}

it("E12: disabling a rule resolves its open incident, says why, and announces it once", async () => {
  await openOne();
  expect((await change({ enabled: false })).status).toBe(200);
  await change({ enabled: false });
  const [incident] = await incidents();
  expect(incident).toMatchObject({ resolution: "rule_disabled", resolved_at: expect.any(Date) });
  const events = await pool.query("SELECT type, actor_type, actor_id, detail FROM incident_events ORDER BY id");
  expect(events.rows[1]).toEqual({ type: "resolved", actor_type: "user", actor_id: admin.id, detail: { resolution: "rule_disabled" } });
  const jobs = await pool.query("SELECT payload FROM jobs WHERE payload->>'event' = 'resolved'");
  expect(jobs.rows).toEqual([{ payload: { incidentId: incident.id, channel: "slack", event: "resolved" } }]);
});

it("E13: deleting a rule keeps its incidents, resolves the open one and hides the rule", async () => {
  await openOne();
  expect((await remove()).status).toBe(204);
  expect(await incidents()).toEqual([expect.objectContaining({ resolution: "rule_archived", resolved_at: expect.any(Date) })]);
  const { rows } = await pool.query("SELECT enabled, archived_at FROM alert_rules");
  expect(rows).toEqual([{ enabled: false, archived_at: expect.any(Date) }]);

  const list = await request(app).get(`/v1/services/${serviceId}/alert-rules`).set(admin.headers);
  expect(list.body).toEqual([]);
  expect((await request(app).get(`/v1/alert-rules/${ruleId}`).set(admin.headers)).status).toBe(404);
  expect((await change({ enabled: true })).status).toBe(404);
  expect((await remove()).status).toBe(404);
});

it("other changes leave the open incident alone", async () => {
  await openOne();
  await change({ config: { count: 5 } });
  await change({ recoveryCount: 4 });
  expect((await incidents())[0].resolved_at).toBeNull();
});

it("new rules need two healthy checks by default, and the limits are checked", async () => {
  expect((await create({ type: "consecutive_failures", config: { count: 1 } })).body.recovery_count).toBe(2);
  expect((await create({ type: "consecutive_failures", config: { count: 1 }, recoveryCount: 20 })).body.recovery_count).toBe(20);
  for (const recoveryCount of [0, 21, 1.5, "2"]) {
    expect((await create({ type: "consecutive_failures", config: { count: 1 }, recoveryCount })).status).toBe(400);
    expect((await change({ recoveryCount })).status).toBe(400);
  }
});

it("a change waits for an evaluation in progress, so the incident it opens is resolved too", async () => {
  let disabled: Promise<unknown> | undefined;
  await withTransaction(async (db) => {
    await db.query("SELECT 1 FROM services WHERE id = $1 FOR NO KEY UPDATE", [serviceId]);
    disabled = change({ enabled: false }).then((response) => response);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect((await db.query("SELECT enabled FROM alert_rules WHERE id = $1", [ruleId])).rows[0].enabled).toBe(true);
    await openIncident(db, {
      serviceId, ruleId, summary: "x", rule: { type: "consecutive_failures", config: {}, recoveryCount: 1 }, evaluatedAt: null,
    });
  });
  await disabled;
  expect(await incidents()).toEqual([expect.objectContaining({ resolution: "rule_disabled" })]);
});

it("disabling a rule while workers evaluate it leaves nothing open", async () => {
  await fail();
  for (let round = 0; round < 25; round++) {
    await change({ enabled: true });
    await Promise.all([
      evaluateRulesForService(serviceId), change({ enabled: false }), evaluateRulesForService(serviceId), evaluateRulesForService(serviceId),
    ]);
    expect((await incidents()).filter((incident) => !incident.resolved_at)).toEqual([]);
  }
}, 30_000);
