import request from "supertest";
import app from "../app";
import { pool } from "../config/db";
import { operator } from "./credentials";

let token: string;

beforeEach(async () => {
  const response = await request(app).post("/v1/auth/login").send(operator);
  token = response.body.accessToken;
});

async function insertService({ age = "40 days", interval = 30, name = "Uptime target" } = {}): Promise<string> {
  const { rows } = await pool.query(
    `INSERT INTO services (name, url, check_interval_seconds, created_at)
     VALUES ($1, 'http://localhost:5000/health', $2, now() - $3::interval)
     RETURNING id`,
    [name, interval, age]
  );
  return rows[0].id;
}

/** One check every 30s, the newest `newest` ago. Only the newest `successful` checks succeed. */
async function insertChecks(
  serviceId: string,
  { total, successful = total, newest = "0s", latency = "100" }: { total: number; successful?: number; newest?: string; latency?: string }
): Promise<void> {
  await pool.query(
    `INSERT INTO checks (service_id, checked_at, status_code, latency_ms, success)
     SELECT $1, now() - $4::interval - n * interval '30 seconds',
            CASE WHEN n < $3 THEN 200 ELSE 500 END, ${latency}, n < $3
     FROM generate_series(0, $2::int - 1) AS n`,
    [serviceId, total, successful, newest]
  );
}

async function details(serviceId: string) {
  const response = await request(app).get(`/v1/services/${serviceId}`).set("Authorization", `Bearer ${token}`);
  expect(response.status).toBe(200);
  return response.body;
}

async function list() {
  const response = await request(app).get("/v1/services").set("Authorization", `Bearer ${token}`);
  expect(response.status).toBe(200);
  return response.body;
}

describe("Uptime", () => {
  it("E5: 24h uptime uses every check in the window", async () => {
    const serviceId = await insertService();
    await insertChecks(serviceId, { total: 2879, successful: 500 });
    expect((await details(serviceId)).uptime["24h"]).toBe(17.37);
  });

  it("counts every check in the 7 and 30 day windows, and none outside them", async () => {
    const serviceId = await insertService();
    // 31 days of checks: the newest 10 days succeed, the rest fail.
    await insertChecks(serviceId, { total: 31 * 2880, successful: 10 * 2880, newest: "1s" });
    const { uptime } = await details(serviceId);
    expect(uptime).toEqual({ "24h": 100, "7d": 100, "30d": 33.33 });
  }, 20_000); // Inserts 89,280 rows, which takes 2 s alone and longer next to other suites.

  it("E5b: a service with no checks is UNKNOWN with null uptime", async () => {
    const serviceId = await insertService();
    expect(await details(serviceId)).toMatchObject({
      status: "UNKNOWN",
      lastCheckAt: null,
      latestCheck: null,
      uptime: { "24h": null, "7d": null, "30d": null },
      coverage: { "24h": 0, "7d": 0, "30d": 0 },
    });
  });

  it("gives null only for the windows without checks", async () => {
    const serviceId = await insertService();
    await insertChecks(serviceId, { total: 10, newest: "3 days" });
    expect((await details(serviceId)).uptime).toEqual({ "24h": null, "7d": 100, "30d": 100 });
  });
});

describe("Coverage", () => {
  it("is the share of the window that checks account for", async () => {
    const serviceId = await insertService();
    await insertChecks(serviceId, { total: 1440 });
    expect((await details(serviceId)).coverage).toEqual({ "24h": 0.5, "7d": 0.0714, "30d": 0.0167 });
  });

  it("counts from service creation and never exceeds 1", async () => {
    const half = await insertService({ age: "1 hour" });
    await insertChecks(half, { total: 60 });
    expect((await details(half)).coverage["30d"]).toBeCloseTo(0.5, 2);

    const tooMany = await insertService({ age: "10 minutes" });
    await insertChecks(tooMany, { total: 100 });
    expect((await details(tooMany)).coverage).toEqual({ "24h": 1, "7d": 1, "30d": 1 });
  });
});

describe("Status", () => {
  it.each([
    ["80 seconds", "UP"],
    ["100 seconds", "UNKNOWN"],
  ])("with a 30s interval and the latest check %s old is %s", async (newest, status) => {
    const serviceId = await insertService();
    await insertChecks(serviceId, { total: 3, newest });
    expect((await details(serviceId)).status).toBe(status);
  });

  it("is UNKNOWN, not DOWN, when the last failure is old", async () => {
    const serviceId = await insertService();
    await insertChecks(serviceId, { total: 3, successful: 0, newest: "1 hour" });
    const body = await details(serviceId);
    expect(body.status).toBe("UNKNOWN");
    expect(body.latestCheck.success).toBe(false);
  });

  it("is DOWN when the latest check failed", async () => {
    const serviceId = await insertService();
    await insertChecks(serviceId, { total: 3, successful: 0 });
    expect((await details(serviceId)).status).toBe("DOWN");
  });

  it("is DEGRADED when the latest check was slow", async () => {
    const serviceId = await insertService();
    await insertChecks(serviceId, { total: 1, latency: "1001" });
    expect((await details(serviceId)).status).toBe("DEGRADED");
  });

  it("is DEGRADED only while an incident is open", async () => {
    const serviceId = await insertService();
    await insertChecks(serviceId, { total: 1 });
    await pool.query(
      `WITH rule AS (INSERT INTO alert_rules (service_id, type) VALUES ($1, 'consecutive_failures') RETURNING id)
       INSERT INTO incidents (service_id, rule_id, summary) SELECT $1, id, 'open' FROM rule`,
      [serviceId]
    );
    expect((await details(serviceId)).status).toBe("DEGRADED");
    await pool.query("UPDATE incidents SET resolved_at = now()");
    expect((await details(serviceId)).status).toBe("UP");
  });
});

describe("Latency", () => {
  it("uses the nearest rank over every check of the last 24 hours", async () => {
    const serviceId = await insertService();
    // Latencies 1-1000 in the window, which is more than the old limit of 500 rows.
    await insertChecks(serviceId, { total: 1000, latency: "n + 1" });
    await insertChecks(serviceId, { total: 100, newest: "25 hours", latency: "9999" });
    expect((await details(serviceId)).latency).toEqual({ p50: 500, p95: 950, p99: 990 });
  });

  it("handles a single check, and stays 0 without checks", async () => {
    const single = await insertService();
    await insertChecks(single, { total: 1, latency: "120" });
    expect((await details(single)).latency).toEqual({ p50: 120, p95: 120, p99: 120 });

    const none = await insertService();
    expect((await details(none)).latency).toEqual({ p50: 0, p95: 0, p99: 0 });
  });
});

describe("Service list", () => {
  it("matches the detail endpoint for every service, newest service first", async () => {
    const older = await insertService({ name: "older", age: "20 days" });
    const newer = await insertService({ name: "newer", age: "2 days", interval: 60 });
    const empty = await insertService({ name: "empty", age: "1 day" });
    await insertChecks(older, { total: 5000, successful: 4000 });
    await insertChecks(newer, { total: 700, successful: 0, latency: "n" });

    const services = await list();
    expect(services.map((service: { id: string }) => service.id)).toEqual([empty, newer, older]);
    for (const service of services) {
      const { coverage, ...rest } = await details(service.id);
      expect(service).toMatchObject(rest);
      // The window grows between the two requests, so coverage may differ in the last digit.
      for (const range of ["24h", "7d", "30d"]) {
        expect(service.coverage[range]).toBeCloseTo(coverage[range], 3);
      }
    }
  });

  it("runs one query however many services there are", async () => {
    for (let n = 0; n < 5; n++) {
      await insertService({ name: `service ${n}` });
    }
    const query = jest.spyOn(pool, "query");
    try {
      expect(await list()).toHaveLength(5);
      expect(query).toHaveBeenCalledTimes(1);
    } finally {
      query.mockRestore();
    }
  });

  it("never returns the key hash", async () => {
    await insertService();
    expect(JSON.stringify(await list())).not.toContain("api_key_hash");
  });
});
