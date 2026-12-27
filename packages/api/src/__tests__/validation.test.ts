import request from "supertest";
import app from "../app";
import { pool } from "../config/db";
import { operator } from "./credentials";

const MISSING_ID = "00000000-0000-4000-8000-000000000000";
let token: string;
let serviceId: string;

type Method = "get" | "post" | "patch" | "delete";
function send(method: Method, path: string, body?: unknown) {
  const call = request(app)[method](path).set("Authorization", `Bearer ${token}`);
  return body === undefined ? call : call.send(body as object);
}

function expectError(response: request.Response, status: number, code: string) {
  expect(response.body).toEqual({
    error: expect.objectContaining({ code, message: expect.any(String), requestId: expect.any(String) }),
  });
  expect(response.status).toBe(status);
  expect(response.headers["x-request-id"]).toBe(response.body.error.requestId);
}

const service = (change: object = {}) => ({ name: "Target", url: "http://localhost:5000/health", ...change });

async function insertRule(type: string, config: unknown): Promise<string> {
  const { rows } = await pool.query(
    "INSERT INTO alert_rules (service_id, type, config) VALUES ($1, $2, $3) RETURNING id",
    [serviceId, type, JSON.stringify(config)]
  );
  return rows[0].id;
}

beforeEach(async () => {
  token = (await request(app).post("/v1/auth/login").send(operator)).body.accessToken;
  serviceId = (await send("post", "/v1/services", service())).body.id;
});

describe("Path IDs (E3)", () => {
  it.each<[Method, string]>([
    ["get", "/v1/services/not-a-uuid"],
    ["get", "/v1/services/not-a-uuid/checks"],
    ["get", "/v1/services/not-a-uuid/errors"],
    ["get", "/v1/services/not-a-uuid/incidents"],
    ["get", "/v1/services/not-a-uuid/alert-rules"],
    ["post", "/v1/services/not-a-uuid/alert-rules"],
    ["get", "/v1/alert-rules/not-a-uuid"],
    ["patch", "/v1/alert-rules/not-a-uuid"],
    ["delete", "/v1/alert-rules/not-a-uuid"],
    ["get", "/v1/services/%ff"],
  ])("%s %s is 400", async (method, path) => {
    const body = method === "post" ? { type: "consecutive_failures", config: { count: 3 } } : undefined;
    expectError(await send(method, path, body), 400, "VALIDATION_ERROR");
  });

  it("asks for a login before it looks at the ID", async () => {
    expectError(await request(app).get("/v1/services/not-a-uuid"), 401, "UNAUTHORIZED");
  });
});

describe("Bodies and queries", () => {
  it("malformed JSON is 400 (E3)", async () => {
    const response = await request(app)
      .post("/v1/auth/login")
      .set("Content-Type", "application/json")
      .send('{"email": ');
    expectError(response, 400, "VALIDATION_ERROR");
    expect(response.text).not.toContain("SyntaxError");
  });

  it("a body over the limit is 413", async () => {
    expectError(await send("post", "/v1/services", service({ name: "x".repeat(200_000) })), 413, "PAYLOAD_TOO_LARGE");
  });

  it("text that Postgres can't store is 400", async () => {
    expectError(await send("post", "/v1/services", service({ name: "a\u0000b" })), 400, "VALIDATION_ERROR");
  });

  it.each(["checks", "errors"])("an unknown range on %s is 400, and known ones work", async (resource) => {
    expectError(await send("get", `/v1/services/${serviceId}/${resource}?range=2y`), 400, "VALIDATION_ERROR");
    for (const query of ["", "?range=1h", "?range=24h", "?range=7d", "?range=30d"]) {
      expect((await send("get", `/v1/services/${serviceId}/${resource}${query}`)).status).toBe(200);
    }
  });
});

describe("Not found", () => {
  it.each<[Method, string, object | undefined]>([
    ["get", `/v1/services/${MISSING_ID}`, undefined],
    ["get", `/v1/alert-rules/${MISSING_ID}`, undefined],
    ["patch", `/v1/alert-rules/${MISSING_ID}`, { enabled: false }],
    ["patch", `/v1/alert-rules/${MISSING_ID}`, { config: { count: 3 } }],
    ["delete", `/v1/alert-rules/${MISSING_ID}`, undefined],
    ["post", `/v1/services/${MISSING_ID}/alert-rules`, { type: "consecutive_failures", config: { count: 3 } }],
    ["get", "/v1/nothing-here", undefined],
  ])("%s %s is 404", async (method, path, body) => {
    expectError(await send(method, path, body), 404, "NOT_FOUND");
  });
});

describe("Service ranges (E15)", () => {
  it.each([
    ["interval below 5", { checkIntervalSeconds: 4, timeoutMs: 1000 }],
    ["interval above a day", { checkIntervalSeconds: 86_401 }],
    ["interval that overflows a timer", { checkIntervalSeconds: 2_147_484 }],
    ["interval with decimals", { checkIntervalSeconds: 30.5 }],
    ["interval as text", { checkIntervalSeconds: "30" }],
    ["timeout below 100", { timeoutMs: 99 }],
    ["timeout above a minute", { checkIntervalSeconds: 300, timeoutMs: 60_001 }],
    ["timeout equal to the interval", { checkIntervalSeconds: 10, timeoutMs: 10_000 }],
    ["status code below 100", { expectedStatusCode: 99 }],
    ["status code above 599", { expectedStatusCode: 600 }],
    ["empty name", { name: "  " }],
  ])("rejects %s", async (_name, change) => {
    expectError(await send("post", "/v1/services", service(change)), 400, "VALIDATION_ERROR");
  });

  it.each([
    [{ checkIntervalSeconds: 5, timeoutMs: 4999, expectedStatusCode: 100 }],
    [{ checkIntervalSeconds: 86_400, timeoutMs: 60_000, expectedStatusCode: 599 }],
  ])("accepts the limits %j", async (change) => {
    const response = await send("post", "/v1/services", service(change));
    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      check_interval_seconds: change.checkIntervalSeconds,
      timeout_ms: change.timeoutMs,
      expected_status_code: change.expectedStatusCode,
    });
  });

  it.each([
    [{}, 30, 5000],
    [{ checkIntervalSeconds: 5 }, 5, 4000],
    [{ checkIntervalSeconds: 6 }, 6, 5000],
  ])("fills in a timeout below the interval when none is sent: %j", async (change, interval, timeout) => {
    const response = await send("post", "/v1/services", service(change));
    expect(response.body).toMatchObject({ check_interval_seconds: interval, timeout_ms: timeout });
  });

  it("never changes a timeout that was sent", async () => {
    expectError(
      await send("post", "/v1/services", service({ checkIntervalSeconds: 5, timeoutMs: 5000 })),
      400,
      "VALIDATION_ERROR"
    );
  });
});

describe("Alert rule configs (E6)", () => {
  const create = (type: string, config: unknown) =>
    send("post", `/v1/services/${serviceId}/alert-rules`, { type, config });

  it.each([
    ["consecutive_failures", { count: "abc" }],
    ["consecutive_failures", { count: "3" }],
    ["consecutive_failures", { count: 0 }],
    ["consecutive_failures", { count: 21 }],
    ["consecutive_failures", { count: 2.5 }],
    ["consecutive_failures", { thresholdMs: 500 }],
    ["consecutive_failures", {}],
    ["consecutive_failures", null],
    ["latency_p95_threshold", { thresholdMs: 0 }],
    ["latency_p95_threshold", { thresholdMs: 60_001 }],
    ["latency_p95_threshold", { thresholdMs: 500, sampleWindow: 4 }],
    ["latency_p95_threshold", { thresholdMs: 500, sampleWindow: 201 }],
    ["error_rate_threshold", { maxErrors: 0 }],
    ["error_rate_threshold", { maxErrors: 100_001 }],
    ["error_rate_threshold", { maxErrors: 5, windowSeconds: 59 }],
    ["error_rate_threshold", { maxErrors: 5, windowSeconds: 3601 }],
    ["slo_burn_rate", { count: 3 }],
  ])("rejects %s with %j", async (type, config) => {
    expectError(await create(type, config), 400, "VALIDATION_ERROR");
  });

  it.each([
    ["consecutive_failures", { count: 1 }, { count: 1 }],
    ["consecutive_failures", { count: 20, note: "ignored" }, { count: 20 }],
    ["latency_p95_threshold", { thresholdMs: 60_000, sampleWindow: 200 }, { thresholdMs: 60_000, sampleWindow: 200 }],
    ["latency_p95_threshold", { thresholdMs: 1 }, { thresholdMs: 1, sampleWindow: 10 }],
    ["error_rate_threshold", { maxErrors: 100_000, windowSeconds: 60 }, { maxErrors: 100_000, windowSeconds: 60 }],
    ["error_rate_threshold", { maxErrors: 1 }, { maxErrors: 1, windowSeconds: 300 }],
  ])("accepts %s with %j", async (type, config, stored) => {
    const response = await create(type, config);
    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ type, config: stored, enabled: true });
  });

  it("checks a changed config against the stored type", async () => {
    const id = await insertRule("latency_p95_threshold", { thresholdMs: 500 });
    expectError(await send("patch", `/v1/alert-rules/${id}`, { config: { count: 3 } }), 400, "VALIDATION_ERROR");
    const response = await send("patch", `/v1/alert-rules/${id}`, { config: { thresholdMs: 900, sampleWindow: 20 } });
    expect(response.status).toBe(200);
    expect(response.body.config).toEqual({ thresholdMs: 900, sampleWindow: 20 });
  });

  it("needs a matching config when the type changes", async () => {
    const id = await insertRule("consecutive_failures", { count: 3 });
    const path = `/v1/alert-rules/${id}`;
    expectError(await send("patch", path, { type: "error_rate_threshold" }), 400, "VALIDATION_ERROR");
    const response = await send("patch", path, { type: "error_rate_threshold", config: { maxErrors: 7 } });
    expect(response.body).toMatchObject({ type: "error_rate_threshold", config: { maxErrors: 7, windowSeconds: 300 } });
  });

  it("can switch off a rule whose old config breaks the new limits", async () => {
    const id = await insertRule("consecutive_failures", { count: 500 });
    const response = await send("patch", `/v1/alert-rules/${id}`, { enabled: false });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ enabled: false, config: { count: 500 } });
  });
});

it("refuses a name that no list can show", async () => {
  expectError(await send("post", "/v1/services", service({ name: "x".repeat(101) })), 400, "VALIDATION_ERROR");
  expect((await send("post", "/v1/services", service({ name: "x".repeat(100) }))).status).toBe(201);
});

it("tells nobody to keep an answer, and doesn't name its software", async () => {
  const { headers } = await send("get", "/v1/services");
  expect(headers["cache-control"]).toBe("no-store");
  expect(headers).not.toHaveProperty("x-powered-by");
});
