import { randomUUID } from "crypto";
import request from "supertest";
import app from "../app";
import { pool } from "../config/db";
import { signInAs } from "./credentials";

let admin: Awaited<ReturnType<typeof signInAs>>;
let id: string;

beforeEach(async () => {
  admin = await signInAs("admin");
  const created = await request(app)
    .post("/v1/services")
    .set(admin.headers)
    .send({ name: "Shop", url: "http://not-registered.invalid/a", checkIntervalSeconds: 30, timeoutMs: 4000 });
  id = created.body.id;
  await pool.query("TRUNCATE audit_log");
});

const patch = (body: object, service = id) => request(app).patch(`/v1/services/${service}`).set(admin.headers).send(body);
const stored = async () => (await pool.query("SELECT * FROM services WHERE id = $1", [id])).rows[0];

/** A row from before the limits: checked every 2 seconds with a timeout above that. */
const makeLegacy = () => pool.query("UPDATE services SET check_interval_seconds = 2, timeout_ms = 5000 WHERE id = $1", [id]);

describe("PATCH /v1/services/:id", () => {
  it("changes every field, keeps the key and returns the service without secrets", async () => {
    const { api_key_hash: hash } = await stored();
    const response = await patch({
      name: "  Web shop ",
      url: "http://not-registered.invalid/b?token=x",
      checkIntervalSeconds: 60,
      expectedStatusCode: 204,
      timeoutMs: 9000,
    });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id,
      name: "Web shop",
      url: "http://not-registered.invalid/b?token=x",
      check_interval_seconds: 60,
      expected_status_code: 204,
      timeout_ms: 9000,
    });
    expect(response.body).not.toHaveProperty("api_key_hash");
    const { rows } = await pool.query("SELECT actor_id, action, target_id, detail FROM audit_log");
    expect(rows).toEqual([
      {
        actor_id: admin.id,
        action: "service.updated",
        target_id: id,
        detail: { name: "Web shop", url: "http://not-registered.invalid/b", checkIntervalSeconds: 60, expectedStatusCode: 204, timeoutMs: 9000 },
      },
    ]);
    expect((await stored()).api_key_hash).toBe(hash);
  });

  it("applies a new URL or interval at once", async () => {
    const dueIn = async () =>
      Number((await pool.query("SELECT extract(epoch FROM next_check_at - now()) AS s FROM check_schedules WHERE service_id = $1", [id])).rows[0].s);
    // A new service is due at once.
    expect(Math.abs(await dueIn())).toBeLessThan(5);
    await pool.query("UPDATE check_schedules SET next_check_at = now() + interval '1 day'");
    await patch({ name: "Renamed" });
    expect(await dueIn()).toBeGreaterThan(86_000);
    await patch({ checkIntervalSeconds: 60 });
    expect(Math.abs((await dueIn()) - 60)).toBeLessThan(5);
    await patch({ url: "http://not-registered.invalid/new", checkIntervalSeconds: 600 });
    expect(Math.abs(await dueIn())).toBeLessThan(5);
  });

  it("changes only the fields it gets", async () => {
    const before = await stored();
    await patch({ name: "Renamed" });
    const after = await stored();
    expect(after).toEqual({ ...before, name: "Renamed", updated_at: after.updated_at });
    expect(after.updated_at.getTime()).toBeGreaterThan(before.updated_at.getTime());
  });

  it("a service from before the limits can be renamed, but not given a timeout above its interval", async () => {
    await makeLegacy();
    expect((await patch({ name: "Renamed" })).status).toBe(200);
    expect((await patch({ timeoutMs: 2000 })).status).toBe(400);
    expect((await patch({ timeoutMs: 1500 })).status).toBe(200);
  });

  it.each([
    ["nothing", {}],
    ["only unknown fields", { api_key_hash: "x" }],
    ["an empty name", { name: " " }],
    ["a bad URL", { url: "nonsense" }],
    ["an interval below 5", { checkIntervalSeconds: 4 }],
    ["an interval that isn't a number", { checkIntervalSeconds: "60" }],
    ["a timeout above 60 seconds", { timeoutMs: 60_001, checkIntervalSeconds: 300 }],
    ["a bad status code", { expectedStatusCode: 700 }],
    ["a timeout above the stored interval", { timeoutMs: 30_000 }],
    ["an interval below the stored timeout", { checkIntervalSeconds: 5, timeoutMs: 5000 }],
  ])("refuses %s and changes nothing", async (_name, body) => {
    const before = await stored();
    const response = await patch(body);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(response.status).toBe(400);
    expect(await stored()).toEqual(before);
  });

  it("names the field when only the merged values conflict", async () => {
    await patch({ timeoutMs: 20_000 });
    const response = await patch({ checkIntervalSeconds: 10 });
    expect(response.body.error.details.fieldErrors).toEqual({ timeoutMs: ["timeoutMs must be below the check interval"] });
  });

  it("two parallel changes can't leave a timeout above the interval", async () => {
    for (let round = 0; round < 10; round++) {
      await pool.query("UPDATE services SET check_interval_seconds = 30, timeout_ms = 4000 WHERE id = $1", [id]);
      await Promise.all([patch({ timeoutMs: 20_000 }), patch({ checkIntervalSeconds: 10 })]);
      const { check_interval_seconds: interval, timeout_ms: timeout } = await stored();
      expect(timeout).toBeLessThan(interval * 1000);
    }
  });

  it("E4: refuses a blocked address, also on a service that exists", async () => {
    const response = await patch({ url: "http://169.254.169.254/latest/meta-data/" });
    expect(response.body.error.code).toBe("TARGET_NOT_ALLOWED");
    expect((await stored()).url).toBe("http://not-registered.invalid/a");
  });

  it("answers 404 for an unknown service and 400 for a malformed ID", async () => {
    expect((await patch({ name: "x" }, randomUUID())).status).toBe(404);
    expect((await patch({ name: "x" }, "1")).status).toBe(400);
  });
});

describe("DELETE /v1/services/:id", () => {
  const remove = (service = id) => request(app).delete(`/v1/services/${service}`).set(admin.headers);

  it("removes the service with all its data, and nothing of others", async () => {
    const { rows: others } = await pool.query("INSERT INTO services (name, url) VALUES ('Other', 'http://not-registered.invalid') RETURNING id");
    for (const service of [id, others[0].id]) {
      await pool.query("INSERT INTO checks (service_id, checked_at, latency_ms, success) VALUES ($1, now(), 5, true)", [service]);
      await pool.query("INSERT INTO error_events (service_id, message, occurred_at) VALUES ($1, 'failed', now())", [service]);
      const rule = await pool.query(
        `INSERT INTO alert_rules (service_id, type, config) VALUES ($1, 'consecutive_failures', '{"count":3}') RETURNING id`,
        [service]
      );
      await pool.query("INSERT INTO incidents (service_id, rule_id, opened_at, summary) VALUES ($1, $2, now(), 'open')", [service, rule.rows[0].id]);
    }
    expect((await remove()).status).toBe(204);
    for (const table of ["checks", "error_events", "alert_rules", "incidents"]) {
      const { rows } = await pool.query(`SELECT service_id FROM ${table}`);
      expect([table, rows]).toEqual([table, [{ service_id: others[0].id }]]);
    }
    const { rows } = await pool.query("SELECT actor_id, action, target_id, detail FROM audit_log");
    expect(rows).toEqual([
      { actor_id: admin.id, action: "service.deleted", target_id: id, detail: { name: "Shop", url: "http://not-registered.invalid/a" } },
    ]);
    expect((await remove()).status).toBe(404);
  });
});
