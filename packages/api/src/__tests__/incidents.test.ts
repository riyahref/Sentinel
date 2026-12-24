import { randomUUID } from "crypto";
import request from "supertest";
import app from "../app";
import { pool } from "../config/db";
import { redis } from "../config/redis";
import { signInAs } from "./credentials";

// Loaded like this because the API's own build may not contain files of other packages.
const { openIncident, resolveIncident } = require("@sentinel/platform") as typeof import("@sentinel/platform");

let admin: Awaited<ReturnType<typeof signInAs>>;
let viewer: Awaited<ReturnType<typeof signInAs>>;
let serviceId: string;
let otherService: string;

const addService = async (name: string) =>
  (await pool.query("INSERT INTO services (name, url) VALUES ($1, 'http://not-registered.invalid/') RETURNING id", [name])).rows[0].id;

beforeEach(async () => {
  admin = await signInAs("admin");
  viewer = await signInAs("viewer");
  serviceId = await addService("Shop");
  otherService = await addService("Blog");
});

async function open(service = serviceId): Promise<string> {
  const { rows } = await pool.query("INSERT INTO alert_rules (service_id, type) VALUES ($1, 'consecutive_failures') RETURNING id", [service]);
  return (await openIncident(pool, {
    serviceId: service, ruleId: rows[0].id, summary: "3 failures", evaluatedAt: null,
    rule: { type: "consecutive_failures", config: { count: 3 }, recoveryCount: 2 },
  }))!;
}
const list = (query = "") => request(app).get(`/v1/incidents${query}`).set(viewer.headers);
const ids = async (query = "") => (await list(query).expect(200)).body.map(({ id }: { id: string }) => id);
const acknowledge = (id: string) => request(app).post(`/v1/incidents/${id}/acknowledge`).set(admin.headers);

describe("GET /v1/incidents", () => {
  it("lists every service's incidents, newest first, and filters them", async () => {
    const first = await open();
    const second = await open(otherService);
    const third = await open();
    await resolveIncident(pool, first, "recovered");
    expect(await ids()).toEqual([third, second, first]);
    expect(await ids("?status=open")).toEqual([third, second]);
    expect(await ids("?status=resolved")).toEqual([first]);
    expect(await ids(`?serviceId=${serviceId}&status=open`)).toEqual([third]);
    expect((await list("?status=resolved")).body[0]).toEqual({
      id: first, service_id: serviceId, service_name: "Shop", rule_id: expect.any(String), summary: "3 failures",
      opened_at: expect.any(String), resolved_at: expect.any(String), resolution: "recovered", acknowledged_at: null,
      created_at: expect.any(String), updated_at: expect.any(String),
    });
  });

  it("pages through all of them, also when several opened at the same moment", async () => {
    const all: string[] = [];
    for (let n = 0; n < 7; n++) all.unshift(await open());
    await pool.query("UPDATE incidents SET opened_at = '2026-01-01T00:00:00.123456Z'");
    const seen: string[] = [];
    let cursor: string | undefined = "";
    do {
      const response: request.Response = await list(`?limit=3${cursor && `&before=${cursor}`}`).expect(200);
      seen.push(...response.body.map(({ id }: { id: string }) => id));
      cursor = response.headers["x-next-cursor"];
    } while (cursor);
    expect(seen).toHaveLength(7);
    expect(new Set(seen)).toEqual(new Set(all));
  });

  it("lets the dashboard of another origin read the cursor", async () => {
    const response = await list().set("Origin", "http://localhost:3001");
    expect(response.headers["access-control-expose-headers"]).toContain("X-Next-Cursor");
  });

  it.each(["status=closed", "serviceId=x", "limit=0", "limit=101", "limit=abc", "before=x", "status=open&status=resolved"])(
    "refuses ?%s", async (query) => {
      expect((await list(`?${query}`)).status).toBe(400);
    }
  );
});

describe("GET /v1/incidents/:id", () => {
  it("has the rule as it was, the timeline and the deliveries", async () => {
    const id = await open();
    await acknowledge(id).expect(200);
    await pool.query("UPDATE notification_deliveries SET status = 'failed', attempts = 8, last_error = 'Slack answered 500'");
    await resolveIncident(pool, id, "recovered");
    const { body } = await request(app).get(`/v1/incidents/${id}`).set(admin.headers).expect(200);
    expect(body).toMatchObject({
      id, service_name: "Shop", resolution: "recovered", acknowledged_at: expect.any(String),
      rule: { type: "consecutive_failures", config: { count: 3 }, recoveryCount: 2 },
      events: [
        { type: "opened", actor_type: "system", actor_email: null, detail: { summary: "3 failures" } },
        { type: "acknowledged", actor_type: "user", actor_email: admin.email },
        { type: "resolved", actor_type: "system", detail: { resolution: "recovered" } },
      ],
      deliveries: [
        { channel: "slack", event: "opened", status: "failed", attempts: 8, last_error: "Slack answered 500", sent_at: null },
        { channel: "slack", event: "resolved", status: "pending", attempts: 0 },
      ],
    });
  });

  it("doesn't show other people's e-mail addresses to a viewer", async () => {
    const id = await open();
    await acknowledge(id).expect(200);
    const response = await request(app).get(`/v1/incidents/${id}`).set(viewer.headers).expect(200);
    expect(response.body.events).toHaveLength(2);
    expect(response.text).not.toContain(admin.email);
  });

  it("works for an incident from before Phase 1", async () => {
    const id = await open();
    await pool.query("UPDATE incidents SET rule_snapshot = NULL");
    await pool.query("DELETE FROM incident_events");
    await pool.query("DELETE FROM notification_deliveries");
    const { body } = await request(app).get(`/v1/incidents/${id}`).set(viewer.headers).expect(200);
    expect(body).toMatchObject({ rule: null, events: [], deliveries: [] });
  });

  it("answers 404 and 400", async () => {
    await request(app).get(`/v1/incidents/${randomUUID()}`).set(viewer.headers).expect(404);
    await request(app).get("/v1/incidents/x").set(viewer.headers).expect(400);
  });
});

describe("POST /v1/incidents/:id/acknowledge", () => {
  it("can be repeated, and the first one counts", async () => {
    const id = await open();
    const results = await Promise.all([acknowledge(id), acknowledge(id), acknowledge(id)]);
    expect(results.map(({ status }) => status)).toEqual([200, 200, 200]);
    expect(new Set(results.map(({ body }) => body.acknowledged_at)).size).toBe(1);
    const { rows } = await pool.query("SELECT type FROM incident_events WHERE type = 'acknowledged'");
    expect(rows).toHaveLength(1);
    const audit = await pool.query("SELECT actor_id, target_id FROM audit_log WHERE action = 'incident.acknowledged'");
    expect(audit.rows).toEqual([{ actor_id: admin.id, target_id: id }]);
  });

  it("answers 409 for a resolved incident, and 404 for an unknown one", async () => {
    const id = await open();
    await resolveIncident(pool, id, "recovered");
    expect((await acknowledge(id)).status).toBe(409);
    expect((await acknowledge(randomUUID())).status).toBe(404);
  });
});

it("tells the open dashboards about an acknowledgement and a rule that is switched off", async () => {
  const subscriber = redis.duplicate();
  const received: any[] = [];
  subscriber.on("message", (_channel, message) => message.includes(serviceId) && received.push(JSON.parse(message)));
  await subscriber.subscribe("incident:changed");
  try {
    const id = await open();
    await acknowledge(id).expect(200);
    const { rows } = await pool.query("SELECT rule_id FROM incidents WHERE id = $1", [id]);
    await request(app).patch(`/v1/alert-rules/${rows[0].rule_id}`).set(admin.headers).send({ enabled: false }).expect(200);
    for (let i = 0; received.length < 2 && i < 100; i++) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(received).toEqual([
      { incidentId: id, serviceId, status: "open" },
      { incidentId: id, serviceId, status: "resolved" },
    ]);
  } finally {
    subscriber.disconnect();
  }
});
