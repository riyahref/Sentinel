import pino from "pino";
import { InvestigationChange } from "@sentinel/shared";
import { AiLimits, enqueueJob } from "@sentinel/platform";
import { Databases, WIPE, connect, never, report } from "../../agent/__tests__/helpers";
import { insertRecording, loadRecording } from "../../evals/scenarios";
import { FakeProvider, Script, toolCall } from "../../model/fake";
import { GroqProvider } from "../../model/groq";
import { ProviderError } from "../../model/provider";
import { InvestigatorOptions, runInvestigator } from "../investigationService";

const LIMITS: AiLimits = { requestsPerMinute: 1000, tokensPerMinute: 1_000_000, requestsPerDay: 1000, tokensPerDay: 10_000_000 };
let db: Databases;
let incidentId: string;
let serviceId: string;
let changes: InvestigationChange[];
let running: { stop: AbortController; done: Promise<void> }[];

beforeAll(async () => (db = await connect()));
afterAll(() => db.end());
beforeEach(async () => {
  await db.owner.query(WIPE);
  ({ incidentId, serviceId } = await insertRecording(db.owner, loadRecording("d10")));
  await db.owner.query("UPDATE services SET ai_enabled = true");
  changes = [];
  running = [];
});
afterEach(async () => {
  running.forEach(({ stop }) => stop.abort());
  await Promise.all(running.map(({ done }) => done));
});

function start(change: Partial<InvestigatorOptions> = {}): AbortController {
  const stop = new AbortController();
  const done = runInvestigator(stop.signal, {
    readPool: db.read, writePool: db.write, provider: null, limits: LIMITS, logger: pino({ level: "silent" }), publish: (sent) => changes.push(sent),
    runner: { pollMs: { busy: 20, idle: 20 }, retryDelayMs: () => 50, leaseMs: 1200 }, ...change,
  });
  running.push({ stop, done });
  return stop;
}
const scripted = (...replies: ReturnType<Script>[]) => new FakeProvider((_request, n) => replies[Math.min(n, replies.length) - 1]);
const good = () => scripted({ text: "ready" }, { text: report() });
const announce = (id = incidentId) => enqueueJob(db.owner, { queue: "investigations", payload: { incidentId: id }, dedupeKey: `incident:${id}` });
const all = async () => (await db.owner.query("SELECT * FROM investigations ORDER BY created_at")).rows;
const jobs = async (queue: string) => (await db.owner.query("SELECT * FROM jobs WHERE queue = $1", [queue])).rows;

async function until(condition: () => Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`Timed out: ${JSON.stringify((await db.owner.query("SELECT status, status_reason, attempt FROM investigations")).rows)}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
async function finished() {
  await until(async () => {
    const rows = await all();
    return rows.length > 0 && rows.every(({ status }) => !["queued", "running"].includes(status));
  });
  return (await all()).at(-1);
}

jest.setTimeout(15_000);

describe("without a model", () => {
  it.each(["ai_disabled", "no_key"] as const)("%s: every incident still gets the heuristic report", async (disabledReason) => {
    await announce();
    start({ disabledReason });
    const run = await finished();
    expect(run).toMatchObject({ status: "skipped", status_reason: disabledReason, report: null, requests: 0, heuristic_report: { category: "dependency_outage" } });
    expect(Object.keys(run.evidence)).toEqual(expect.arrayContaining(run.heuristic_report.categoryEvidence));
    expect(await jobs("notifications")).toHaveLength(0);
    expect(changes).toEqual([{ investigationId: run.id, incidentId, status: "skipped" }]);
  });

  it("is off for a service that didn't switch it on", async () => {
    await db.owner.query("UPDATE services SET ai_enabled = false");
    await announce();
    const provider = good();
    start({ provider });
    expect(await finished()).toMatchObject({ status: "skipped", status_reason: "ai_disabled" });
    expect(provider.sent).toHaveLength(0);
  });

  it("an unreachable provider gives the heuristic report", async () => {
    await announce();
    // The guard of the tests refuses this address, like a network without a way out.
    start({ provider: new GroqProvider("k", "m", "https://api.groq.com/openai/v1") });
    expect(await finished()).toMatchObject({ status: "fallback", status_reason: "provider_unavailable", report: null, heuristic_report: { category: "dependency_outage" } });
  });
});

describe("with a model", () => {
  it("stores the report, its evidence and steps, and tells the dashboard, the timeline and Slack", async () => {
    await announce();
    start({ provider: scripted({ toolCalls: [toolCall("get_issues", { service: "SVC2", minutesBefore: 60 })] }, { text: "ready" }, { text: report() }) });
    const run = await finished();
    expect(run).toMatchObject({ status: "completed", status_reason: null, trigger: "auto", attempt: 1, model: "fake", prompt_version: "investigate/v1", requests: 3 });
    expect(run.input_tokens).toBeGreaterThan(1000);
    const { rows: [service] } = await db.owner.query("SELECT name FROM services WHERE id = $1", [serviceId]);
    expect(run.report.summary).toBe(`${service.name} has a bug.`);
    expect(JSON.stringify([run.report, run.heuristic_report, run.evidence])).not.toMatch(/SVC\d/);
    expect(run.evidence.E2).toMatchObject({ kind: "issue", serviceId });
    const steps = await db.owner.query("SELECT attempt, seq, tool, input, is_error FROM investigation_steps");
    expect(steps.rows).toEqual([{ attempt: 1, seq: 1, tool: "get_issues", input: { service: "SVC2", minutesBefore: 60 }, is_error: false }]);
    const events = await db.owner.query("SELECT actor_type, detail FROM incident_events WHERE type = 'investigated'");
    expect(events.rows).toEqual([{ actor_type: "ai", detail: { category: "application_bug", confidence: "medium" } }]);
    expect((await jobs("notifications")).map(({ payload }) => payload)).toEqual([{ event: "investigated", channel: "slack", incidentId, investigationId: run.id }]);
    expect(changes.map(({ status }) => status)).toEqual(["queued", "running", "completed"]);
  });

  it("sends nothing to Slack for low confidence", async () => {
    await announce();
    start({ provider: scripted({ text: "ready" }, { text: report({ confidence: "low" }) }) });
    expect((await finished()).status).toBe("completed");
    expect(await jobs("notifications")).toHaveLength(0);
  });

  it("an incident that is over is left alone, unless someone asks", async () => {
    await db.owner.query("UPDATE incidents SET resolved_at = now()");
    await announce();
    start({ provider: good() });
    expect(await finished()).toMatchObject({ status: "skipped", status_reason: "resolved", heuristic_report: expect.any(Object) });
    const { rows } = await db.owner.query("INSERT INTO investigations (incident_id, trigger) VALUES ($1, 'manual') RETURNING id", [incidentId]);
    await enqueueJob(db.owner, { queue: "investigations", payload: { investigationId: rows[0].id } });
    expect(await finished()).toMatchObject({ id: rows[0].id, status: "completed" });
  });

  it("one automatic run for each service in 30 minutes", async () => {
    await db.owner.query("UPDATE incidents SET resolved_at = NULL");
    await announce();
    const stop = start({ provider: good() });
    await finished();
    stop.abort();
    const { rows } = await db.owner.query(
      `WITH rule AS (INSERT INTO alert_rules (service_id, type) VALUES ($1, 'error_rate_threshold') RETURNING id)
       INSERT INTO incidents (service_id, rule_id, summary) SELECT $1, id, 'Errors' FROM rule RETURNING id`, [serviceId]);
    await announce(rows[0].id);
    const second = good();
    start({ provider: second });
    await until(async () => (await all()).length === 2);
    expect(await finished()).toMatchObject({ status: "skipped", status_reason: "cooling_down" });
    expect(second.sent).toHaveLength(0);
  });

  it("no room for a whole run today", async () => {
    await announce();
    const provider = good();
    start({ provider, limits: { ...LIMITS, tokensPerDay: 19_000 } });
    expect(await finished()).toMatchObject({ status: "fallback", status_reason: "daily_limit", heuristic_report: expect.any(Object) });
    expect(provider.sent).toHaveLength(0);
  });

  it("a mistake in the code ends in the heuristic report too", async () => {
    await announce();
    start({ provider: scripted(new TypeError("x is undefined")) });
    expect(await finished()).toMatchObject({ status: "fallback", status_reason: "internal_error", report: null });
  });
});

describe("one at a time", () => {
  it("three workers and three jobs make one run", async () => {
    for (let n = 0; n < 3; n++) await enqueueJob(db.owner, { queue: "investigations", payload: { incidentId } });
    const slow = new FakeProvider(async (_request, n) => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return n % 2 ? { text: "ready" } : { text: report() };
    });
    for (let n = 0; n < 3; n++) start({ provider: slow });
    let most = 0;
    await until(async () => {
      const { rows } = await db.owner.query("SELECT count(*)::int AS n FROM investigations WHERE status IN ('queued','running')");
      most = Math.max(most, rows[0].n);
      return (await jobs("investigations")).every(({ status }) => status === "done") && (await jobs("model-runs")).every(({ status }) => status === "done");
    });
    expect(most).toBe(1);
    expect((await all()).filter(({ status }) => status === "completed")).toHaveLength(1);
  });

  it("the automatic job does nothing when somebody was faster", async () => {
    const { rows } = await db.owner.query("INSERT INTO investigations (incident_id, trigger) VALUES ($1, 'manual') RETURNING id", [incidentId]);
    await enqueueJob(db.owner, { queue: "investigations", payload: { investigationId: rows[0].id }, dedupeKey: "manual" });
    const provider = good();
    start({ provider });
    expect(await finished()).toMatchObject({ status: "completed", trigger: "manual" });
    await announce();
    await until(async () => (await jobs("investigations")).every(({ status }) => status === "done"));
    expect(await all()).toHaveLength(1);
    expect(provider.sent).toHaveLength(2);
  });

  it("the database refuses a second active one", async () => {
    const add = () => db.owner.query("INSERT INTO investigations (incident_id, trigger) VALUES ($1, 'auto')", [incidentId]);
    await add();
    await expect(add()).rejects.toMatchObject({ code: "23505" });
  });
});

describe("crashes", () => {
  /** As a process leaves it that was killed while it waited for the model. */
  async function killedDuring(attempt: number, requests = 1): Promise<string> {
    const { rows } = await db.owner.query(
      `INSERT INTO investigations (incident_id, trigger, status, attempt, started_at, heuristic_report, requests)
       VALUES ($1, 'auto', 'running', $2, now() - interval '20 seconds', '{"category":"dependency_outage"}', $3) RETURNING id`, [incidentId, attempt, requests]);
    await db.owner.query(
      `INSERT INTO jobs (queue, payload, status, attempts, lease_token, lease_expires_at)
       VALUES ('model-runs', $1, 'running', $2, gen_random_uuid(), now() - interval '1 second')`, [JSON.stringify({ investigationId: rows[0].id }), attempt]);
    for (let n = 1; n <= requests; n++) {
      await db.owner.query("INSERT INTO ai_spend (day, purpose, ref_id, attempt, reserved_requests, reserved_tokens) VALUES (current_date, 'investigation', $1, $2, 1, 5000)", [rows[0].id, n]);
    }
    return rows[0].id;
  }

  it("the next process starts again, with what is left of the limits", async () => {
    const id = await killedDuring(1);
    const provider = good();
    start({ provider });
    expect(await finished()).toMatchObject({ id, status: "completed", attempt: 2 });
    const { rows } = await db.owner.query("SELECT sum(reserved_requests)::int AS requests FROM ai_spend");
    expect(rows[0].requests).toBeLessThanOrEqual(4);
  });

  it("without requests left it is the heuristic report", async () => {
    await killedDuring(1, 4);
    const provider = good();
    start({ provider });
    expect(await finished()).toMatchObject({ status: "fallback", status_reason: "run_limit" });
    expect(provider.sent).toHaveLength(0);
  });

  it("after two crashes it is the heuristic report", async () => {
    await killedDuring(2);
    const provider = good();
    start({ provider });
    expect(await finished()).toMatchObject({ status: "fallback", status_reason: "crashed" });
    expect(provider.sent).toHaveLength(0);
  });

  it("a process that stops hands its run to the next one", async () => {
    await announce();
    const waiting = new FakeProvider((_request, _n, signal) => never(signal));
    const stop = start({ provider: waiting });
    await until(async () => waiting.sent.length === 1);
    stop.abort();
    await running[0].done;
    expect((await all())[0].status).toBe("running");
    start({ provider: good() });
    expect(await finished()).toMatchObject({ status: "completed", attempt: 2 });
  });

  it("a job that is given up frees the incident", async () => {
    await db.owner.query("INSERT INTO investigations (incident_id, trigger, status) VALUES ($1, 'manual', 'queued')", [incidentId]);
    const [{ id }] = await all();
    await enqueueJob(db.owner, { queue: "model-runs", payload: { investigationId: id, incidentId }, maxAttempts: 1 });
    await db.owner.query("UPDATE jobs SET status = 'running', attempts = 1, lease_token = gen_random_uuid(), lease_expires_at = now() - interval '1 second'");
    start({ provider: good() });
    expect(await finished()).toMatchObject({ status: "failed", status_reason: "internal_error" });
  });

  it("a result that comes too late is dropped", async () => {
    await announce();
    start({
      provider: new FakeProvider(async (_request, n) => {
        // Meanwhile another process has taken over.
        if (n === 1) await db.owner.query("UPDATE investigations SET attempt = 2");
        return n === 1 ? { text: "ready" } : { text: report() };
      }),
    });
    await until(async () => (await jobs("model-runs"))[0]?.status === "done");
    expect((await all())[0]).toMatchObject({ status: "running", attempt: 2, report: null });
    expect(await jobs("notifications")).toHaveLength(0);
  });
});

it("a rate limit of the provider blocks the next run too", async () => {
  await announce();
  start({ provider: scripted(new ProviderError("rate_limited", "429", { retryAfterMs: 3_600_000 })) });
  expect(await finished()).toMatchObject({ status: "fallback", status_reason: expect.stringMatching(/minute_limit|rate_limited/) });
  const { rows } = await db.owner.query("SELECT max(blocked_until) > now() + interval '59 minutes' AS blocked FROM ai_spend");
  expect(rows[0].blocked).toBe(true);
});
