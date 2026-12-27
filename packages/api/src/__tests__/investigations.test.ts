import request from "supertest";
import { randomUUID } from "crypto";
import app from "../app";
import { pool } from "../config/db";
import { signInAs } from "./credentials";

let admin: Awaited<ReturnType<typeof signInAs>>;
let viewer: Awaited<ReturnType<typeof signInAs>>;
let serviceId: string;
let incidentId: string;

const report = {
  category: "database", categoryEvidence: ["E1"], summary: "The database is full", confidence: "medium",
  claims: [{ text: "It says so", evidence: ["E1"] }], alternatives: [], nextSteps: [], missingEvidence: [],
};

beforeEach(async () => {
  process.env.AI_ENABLED = "true";
  admin = await signInAs("admin");
  viewer = await signInAs("viewer");
  serviceId = (await pool.query("INSERT INTO services (name, url, ai_enabled) VALUES ('Shop', 'http://shop.invalid/', true) RETURNING id")).rows[0].id;
  const rule = (await pool.query("INSERT INTO alert_rules (service_id, type) VALUES ($1, 'consecutive_failures') RETURNING id", [serviceId])).rows[0].id;
  incidentId = (await pool.query("INSERT INTO incidents (service_id, rule_id, summary) VALUES ($1, $2, 'Down') RETURNING id", [serviceId, rule])).rows[0].id;
  await pool.query("TRUNCATE jobs, ai_spend");
});
afterAll(() => {
  delete process.env.AI_ENABLED;
  delete process.env.AI_REQUESTS_PER_DAY;
});

const start = (id = incidentId, headers = admin.headers) => request(app).post(`/v1/incidents/${id}/investigations`).set(headers);
const add = async (change: Record<string, unknown> = {}) => {
  const row = { incident_id: incidentId, trigger: "auto", status: "completed", report: JSON.stringify(report), heuristic_report: JSON.stringify(report), ...change };
  const columns = Object.keys(row);
  const { rows } = await pool.query(`INSERT INTO investigations (${columns}) VALUES (${columns.map((_, n) => `$${n + 1}`)}) RETURNING id`, Object.values(row));
  return rows[0].id as string;
};

describe("POST /v1/incidents/:id/investigations", () => {
  it("queues one, and returns the active one to the next caller", async () => {
    const first = await start();
    expect([first.status, first.body]).toEqual([202, expect.objectContaining({ incident_id: incidentId, trigger: "manual", status: "queued", requests: 0 })]);
    const second = await start();
    expect([second.status, second.body.id]).toEqual([200, first.body.id]);
    const jobs = await pool.query("SELECT queue, payload FROM jobs");
    expect(jobs.rows).toEqual([{ queue: "investigations", payload: { investigationId: first.body.id } }]);
    const audit = await pool.query("SELECT actor_id, action, target_id FROM audit_log WHERE action LIKE 'investigation%'");
    expect(audit.rows).toEqual([{ actor_id: admin.id, action: "investigation.requested", target_id: first.body.id }]);
  });

  it("creates one for five callers at once", async () => {
    const answers = await Promise.all(Array.from({ length: 5 }, () => start()));
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 200, 200, 200, 202]);
    expect(new Set(answers.map(({ body }) => body.id)).size).toBe(1);
  });

  it("refuses while AI is off, globally or for the service", async () => {
    delete process.env.AI_ENABLED;
    expect((await start()).body.error.code).toBe("AI_DISABLED");
    process.env.AI_ENABLED = "true";
    await pool.query("UPDATE services SET ai_enabled = false");
    const response = await start();
    expect([response.status, response.body.error.code]).toEqual([409, "AI_DISABLED"]);
    expect((await pool.query("SELECT 1 FROM investigations")).rowCount).toBe(0);
  });

  it("refuses when the day has no room for a whole run", async () => {
    process.env.AI_REQUESTS_PER_DAY = "3";
    const response = await start();
    delete process.env.AI_REQUESTS_PER_DAY;
    expect([response.status, response.body.error.code]).toEqual([429, "AI_BUDGET_EXHAUSTED"]);
  });

  it("allows 5 an hour to each user", async () => {
    for (let n = 0; n < 5; n++) expect((await start()).status).toBeLessThan(300);
    const response = await start();
    expect([response.status, response.body.error.code]).toEqual([429, "RATE_LIMITED"]);
    expect((await start(incidentId, (await signInAs("admin")).headers)).status).toBe(200);
  });

  it("knows only existing incidents, and only admins may ask", async () => {
    expect((await start(randomUUID())).status).toBe(404);
    expect((await start("nonsense")).status).toBe(400);
    expect((await start(incidentId, viewer.headers)).status).toBe(403);
  });
});

describe("GET /v1/incidents/:id/investigations", () => {
  const list = (query = "", id = incidentId) => request(app).get(`/v1/incidents/${id}/investigations${query}`).set(viewer.headers);

  it("pages through all of them, newest first, without steps and reports", async () => {
    const ids: string[] = [];
    for (let n = 0; n < 5; n++) ids.unshift(await add());
    const seen: string[] = [];
    let cursor = "";
    do {
      const page = await list(`?limit=2${cursor}`).expect(200);
      expect(page.body.length).toBeLessThanOrEqual(2);
      expect(page.body[0]).not.toHaveProperty("steps");
      expect(page.body[0]).not.toHaveProperty("report");
      seen.push(...page.body.map(({ id }: { id: string }) => id));
      cursor = page.headers["x-next-cursor"] ? `&before=${encodeURIComponent(page.headers["x-next-cursor"])}` : "";
    } while (cursor);
    expect(seen).toEqual(ids);
  });

  it("refuses bad input and unknown incidents", async () => {
    for (const query of ["?limit=0", "?limit=101", "?limit=x", "?before=yesterday"]) expect((await list(query)).status).toBe(400);
    expect((await list("", randomUUID())).status).toBe(404);
    expect((await list("", "nonsense")).status).toBe(400);
  });
});

describe("GET /v1/investigations/:id", () => {
  it("shows both reports and the evidence, and the steps to admins only", async () => {
    const evidence = { E1: { kind: "issue", text: "disk full", serviceId, recordId: null, at: null } };
    const id = await add({ evidence: JSON.stringify(evidence), model: "m", prompt_version: "investigate/v1" });
    await pool.query("INSERT INTO investigation_steps VALUES ($1, 1, 1, 'get_issues', '{}', '\"E2: x\"', '{E2}', false, 5)", [id]);
    const get = (headers: Record<string, string>) => request(app).get(`/v1/investigations/${id}`).set(headers).expect(200);
    const forViewer = (await get(viewer.headers)).body;
    expect(forViewer).toMatchObject({ id, report, heuristic_report: report, evidence, model: "m", prompt_version: "investigate/v1" });
    expect(forViewer).not.toHaveProperty("steps");
    expect((await get(admin.headers)).body.steps).toEqual([{ attempt: 1, seq: 1, tool: "get_issues", input: {}, output: "E2: x", evidence_ids: ["E2"], is_error: false, duration_ms: 5 }]);
  });

  it("answers 404 and 400", async () => {
    for (const [id, status] of [[randomUUID(), 404], ["nonsense", 400]] as const) expect((await request(app).get(`/v1/investigations/${id}`).set(viewer.headers)).status).toBe(status);
  });
});

describe("PUT /v1/investigations/:id/feedback", () => {
  const judge = (id: string, body: object, headers = admin.headers) => request(app).put(`/v1/investigations/${id}/feedback`).set(headers).send(body);

  it("stores the latest verdict and audits each", async () => {
    const id = await add();
    expect((await judge(id, { verdict: "wrong" })).body.feedback).toBe("wrong");
    expect((await judge(id, { verdict: "correct" })).body.feedback).toBe("correct");
    const audit = await pool.query("SELECT detail FROM audit_log WHERE action = 'investigation.feedback' ORDER BY id");
    expect(audit.rows.map(({ detail }) => detail.verdict)).toEqual(["wrong", "correct"]);
  });

  it("refuses bad input, unfinished runs, unknown runs and viewers", async () => {
    const id = await add();
    for (const body of [{}, { verdict: "great" }, { verdict: null }]) expect((await judge(id, body)).status).toBe(400);
    expect((await judge(id, { verdict: "correct" }, viewer.headers)).status).toBe(403);
    expect((await judge(randomUUID(), { verdict: "correct" })).status).toBe(404);
    expect((await judge(await add({ status: "running" }), { verdict: "correct" })).status).toBe(409);
  });
});
