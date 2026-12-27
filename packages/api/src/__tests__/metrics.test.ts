import { randomUUID } from "crypto";
import request from "supertest";
import app from "../app";
import { pool } from "../config/db";
import * as metrics from "../repositories/metricsRepository";
import * as services from "../repositories/servicesRepository";
import { operator, signInAs } from "./credentials";

// The worker writes the rollups. Not an import, because its files are outside of this package.
const { replaceRollups, writeDay } = require("../../../worker/src/repositories/rollupsRepository");

const MINUTE = 60_000;
const DAY = 86_400_000;
const midnight = () => Math.floor(Date.now() / DAY) * DAY;

async function addService(age = "40 days"): Promise<string> {
  const { rows } = await pool.query(
    "INSERT INTO services (name, url, check_interval_seconds, created_at) VALUES ('m', 'http://localhost/', 60, now() - $1::interval) RETURNING id", [age]
  );
  return rows[0].id;
}

interface Check { at: number; success: boolean; latency: number }

const addChecks = (serviceId: string, checks: Check[]) =>
  pool.query(
    "INSERT INTO checks (service_id, checked_at, success, latency_ms) SELECT $1, * FROM unnest($2::timestamptz[], $3::bool[], $4::int[]) ON CONFLICT DO NOTHING",
    [serviceId, checks.map(({ at }) => new Date(at)), checks.map(({ success }) => success), checks.map(({ latency }) => latency)]
  );

/** Days counted back from the last midnight before `now`. */
async function verify(serviceId: string, days: number[], now = Date.now()) {
  await Promise.all(days.map(async (ago) => {
    const day = { serviceId, day: new Date((Math.floor(now / DAY) - ago) * DAY) };
    await replaceRollups(pool, day);
    await writeDay(pool, day);
  }));
}

async function get(path: string, headers?: Record<string, string>) {
  if (headers) return request(app).get(path).set(headers);
  const login = await request(app).post("/v1/auth/login").send(operator);
  return request(app).get(path).set("Authorization", `Bearer ${login.body.accessToken}`);
}

afterEach(() => jest.restoreAllMocks());

describe("Numbers of checks", () => {
  /** Lets a query run at any time of day. */
  function at(now: number) {
    const query = pool.query.bind(pool);
    jest.spyOn(pool, "query").mockImplementation(((text: string, values: unknown[]) =>
      query(text.replaceAll("now()", `timestamptz '${new Date(now).toISOString()}'`), values)) as never);
  }

  const today = midnight();
  it.each([
    ["at midnight", today],
    ["a millisecond after midnight", today + 1],
    ["a millisecond before a 5-minute edge", today - DAY + 7 * 5 * MINUTE - 1],
    ["on a 5-minute edge", today - DAY + 7 * 5 * MINUTE],
    ["a millisecond after it", today - DAY + 7 * 5 * MINUTE + 1],
    ["in the last minute of a day", today - 1000],
  ])("are exact %s, whichever days are verified", async (_name, now) => {
    const edges = [1, 7, 30].flatMap((days) => {
      const start = now - days * DAY;
      const near = [start, Math.floor(start / DAY) * DAY, (Math.floor(start / DAY) + 1) * DAY, Math.ceil(start / (5 * MINUTE)) * 5 * MINUTE];
      return near.flatMap((time) => [time - 1, time, time + 1]);
    });
    const times = [...new Set([...edges, ...Array.from({ length: 400 }, () => now - Math.floor(Math.random() * 32 * DAY)), now])].filter((time) => time <= now);
    const checks = times.map((time) => ({ at: time, success: Math.random() < 0.6, latency: Math.floor(Math.random() * 3000) }));
    const all = Array.from({ length: 32 }, (_, n) => n + 1);

    for (const verified of [[], all, all.filter(() => Math.random() < 0.5), [7, 30], [1, 2, 3]]) {
      const serviceId = await addService();
      await addChecks(serviceId, checks);
      await verify(serviceId, verified, now);
      at(now);
      const count = (days: number) => {
        const inside = checks.filter((check) => check.at >= now - days * DAY);
        const ok = inside.filter(({ success }) => success).length;
        return { total: inside.length, ok, coveredSeconds: inside.length * 60 };
      };
      expect((await services.getServiceWithHealth(serviceId))!.counts).toEqual({ "24h": count(1), "7d": count(7), "30d": count(30) });
      for (const [days, step] of [[7, 1800], [30, 7200]]) {
        const points = await metrics.getDays(serviceId, days, step);
        const sum = (key: "total" | "ok" | "covered_seconds") => points.reduce((total, point) => total + point[key], 0);
        expect({ total: sum("total"), ok: sum("ok"), coveredSeconds: sum("covered_seconds") }).toEqual(count(days));
        for (const point of points) {
          const inside = checks.filter((check) => check.at >= now - days * DAY && Math.floor(check.at / step / 1000) * step * 1000 === point.t.getTime());
          expect([point.total, point.latency_max_ms]).toEqual([inside.length, Math.max(...inside.map(({ latency }) => latency))]);
        }
      }
      jest.restoreAllMocks();
    }
  }, 60_000);

  it("E5: 17.37% stays 17.37%, also from rollups", async () => {
    const serviceId = await addService();
    await addChecks(serviceId, Array.from({ length: 2879 }, (_, n) => ({ at: midnight() - 3 * DAY + n * 30_000, success: n < 500, latency: 5 })));
    await verify(serviceId, Array.from({ length: 31 }, (_, n) => n + 1));
    await pool.query("DELETE FROM checks");
    const { body } = await get(`/v1/services/${serviceId}`);
    expect(body.uptime).toEqual({ "24h": null, "7d": 17.37, "30d": 17.37 });
    expect((await get(`/v1/services/${serviceId}/metrics?range=30d`)).body.uptime).toBe(17.37);
  });
});

describe("GET /v1/services/daily", () => {
  const DAYS = 30;
  /** What the endpoint has to answer, counted without the database. */
  function expected(checks: Check[], now = Date.now()) {
    const first = (Math.floor(now / DAY) - DAYS + 1) * DAY;
    const count = (matches: (check: Check) => boolean) =>
      Array.from({ length: DAYS }, (_, n) => checks.filter((check) => Math.floor((check.at - first) / DAY) === n && matches(check)).length);
    return { total: count(() => true), ok: count(({ success }) => success) };
  }
  const someChecks = (now: number) => {
    const first = (Math.floor(now / DAY) - DAYS + 1) * DAY;
    // On both sides of the first and last midnight, and at random times, also before the window.
    const edges = [first - 1, first, first + 1, midnight() - 1, midnight(), now - 1];
    const times = [...new Set([...edges, ...Array.from({ length: 300 }, () => now - Math.floor(Math.random() * 33 * DAY))])];
    return times.map((at) => ({ at, success: Math.random() < 0.7, latency: 5 }));
  };

  it("counts every check of each service on its day, whichever days are verified", async () => {
    const now = Date.now();
    const all = Array.from({ length: 33 }, (_, n) => n + 1);
    const services = [];
    for (const verified of [[], all, all.filter((day) => day % 2 === 0), all.slice(1), [1]]) {
      const id = await addService();
      const checks = someChecks(now);
      await addChecks(id, checks);
      await verify(id, verified);
      services.push({ id, ...expected(checks, now) });
    }
    const { status, body } = await get("/v1/services/daily");
    expect(status).toBe(200);
    expect(body.from).toBe(new Date(midnight() - 29 * DAY).toISOString().slice(0, 10));
    expect(body.days).toBe(DAYS);
    const byId = (list: { id: string }[]) => [...list].sort((a, b) => a.id.localeCompare(b.id));
    expect(byId(body.services)).toEqual(byId(services));
  });

  it("reads verified days from their daily rows, and today from the raw checks", async () => {
    const id = await addService();
    const checks = [{ at: midnight() - 3 * DAY, success: false, latency: 5 }, { at: Date.now() - 1, success: true, latency: 5 }];
    await addChecks(id, checks);
    await verify(id, all30());
    // As after the retention. Only today still has its checks.
    await pool.query("DELETE FROM checks WHERE checked_at < $1", [new Date(midnight())]);
    const [service] = (await get("/v1/services/daily")).body.services;
    expect(service).toEqual({ id, ...expected(checks) });
    expect(service.total[26]).toBe(1);
    expect(service.ok[26]).toBe(0);
    expect(service.total[29]).toBe(1);
  });

  it("adds a late check to a day that is verified already", async () => {
    const id = await addService();
    await addChecks(id, [{ at: midnight() - 2 * DAY, success: true, latency: 5 }]);
    await verify(id, [2]);
    await addChecks(id, [{ at: midnight() - 2 * DAY + MINUTE, success: false, latency: 5 }]);
    await verify(id, [2]);
    const [service] = (await get("/v1/services/daily")).body.services;
    expect([service.total[27], service.ok[27]]).toEqual([2, 1]);
  });

  it("shows a service without checks as no data, and nothing without services", async () => {
    expect((await get("/v1/services/daily")).body.services).toEqual([]);
    const id = await addService("1 minute");
    await verify(id, [1, 2]);
    expect((await get("/v1/services/daily")).body.services).toEqual([{ id, total: Array(DAYS).fill(0), ok: Array(DAYS).fill(0) }]);
  });

  it("is open to viewers, gives them no address, and is closed to everyone else", async () => {
    await addService();
    const viewer = await get("/v1/services/daily", (await signInAs("viewer")).headers);
    expect(viewer.status).toBe(200);
    expect(Object.keys(viewer.body.services[0])).toEqual(["id", "total", "ok"]);
    expect((await get("/v1/services/daily", (await signInAs("admin")).headers)).body).toEqual(viewer.body);
    expect((await request(app).get("/v1/services/daily")).status).toBe(401);
  });

  const all30 = () => Array.from({ length: 30 }, (_, n) => n + 1);
});

describe("GET /v1/services/:id/metrics", () => {
  it("gives exact percentiles for 24 hours, and a point every 5 minutes", async () => {
    const serviceId = await addService();
    const start = Date.now() - 1000;
    await addChecks(serviceId, Array.from({ length: 1000 }, (_, n) => ({ at: start - n * MINUTE, success: n > 0, latency: n + 1 })));
    const { status, body } = await get(`/v1/services/${serviceId}/metrics`, (await signInAs("viewer")).headers);
    expect(status).toBe(200);
    expect(body).toMatchObject({ range: "24h", uptime: 99.9, latency: { p50: 500, p95: 950, p99: 990, estimated: false } });
    expect(body.coverage).toBeCloseTo(1000 / 1440, 3);
    expect(body.series.length).toBeGreaterThanOrEqual(288);
    expect(body.series.reduce((sum: number, { total }: { total: number }) => sum + total, 0)).toBe(1000);
    expect(body.series[0]).toMatchObject({ total: 0, ok: 0, p95: null });
  });

  it.each([["7d", 30], ["30d", 120]])("labels percentiles over %s as estimates", async (range, minutes) => {
    const serviceId = await addService();
    await addChecks(serviceId, Array.from({ length: 200 }, (_, n) => ({ at: midnight() - 2 * DAY + n * MINUTE, success: true, latency: 120 })));
    await verify(serviceId, [2]);
    const { body } = await get(`/v1/services/${serviceId}/metrics?range=${range}`);
    expect(Object.keys(body)).toEqual(["range", "uptime", "coverage", "latency", "series"]);
    expect(body.latency.estimated).toBe(true);
    // In the slot from 101 to 150 ms, and never above the slowest check.
    for (const value of [body.latency.p50, body.latency.p95, body.latency.p99]) {
      expect(value).toBeGreaterThan(100);
      expect(value).toBeLessThanOrEqual(120);
    }
    expect(body.series.length).toBeLessThanOrEqual(500);
    const times = body.series.map(({ t }: { t: string }) => Date.parse(t));
    expect(new Set(times.slice(1).map((time: number, n: number) => time - times[n]))).toEqual(new Set([minutes * MINUTE]));
  });

  it("has no figures without checks", async () => {
    const serviceId = await addService();
    for (const range of ["24h", "7d", "30d"]) {
      const { body } = await get(`/v1/services/${serviceId}/metrics?range=${range}`);
      expect(body).toMatchObject({ uptime: null, coverage: 0, latency: { p50: null, p95: null, p99: null } });
    }
  });

  it("refuses bad input, unknown services and callers who aren't signed in", async () => {
    const serviceId = await addService();
    expect((await get(`/v1/services/${serviceId}/metrics?range=1y`)).status).toBe(400);
    expect((await get("/v1/services/nonsense/metrics")).status).toBe(400);
    expect((await get(`/v1/services/${randomUUID()}/metrics`)).status).toBe(404);
    expect((await request(app).get(`/v1/services/${serviceId}/metrics`)).status).toBe(401);
  });
});
