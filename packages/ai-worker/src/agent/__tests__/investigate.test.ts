import { AiLimits, reserveRequest, settleRequest, usedByRun } from "@sentinel/platform";
import { randomUUID } from "crypto";
import { collectFacts } from "../../evidence/collect";
import { EvidenceLedger } from "../../evidence/ledger";
import { insertRecording, loadRecording } from "../../evals/scenarios";
import { heuristicReport } from "../../heuristic/report";
import { FakeProvider, Script, toolCall } from "../../model/fake";
import { ProviderError } from "../../model/provider";
import { InvestigateOptions, Limiter, TARGET_TOKENS, investigate } from "../investigate";
import { ToolStep } from "../tools";
import { Databases, WIPE, connect, never, report } from "./helpers";

let db: Databases;
let options: InvestigateOptions;
let steps: ToolStep[];
let runId: string;
const WIDE: AiLimits = { requestsPerMinute: 1000, tokensPerMinute: 1_000_000, requestsPerDay: 1000, tokensPerDay: 10_000_000 };

beforeAll(async () => (db = await connect()));
afterAll(() => db.end());

const limiter = (limits: AiLimits): Limiter => ({
  used: () => usedByRun(db.write, runId),
  reserve: (tokens) => reserveRequest(db.write, runId, tokens, limits),
  settle: (id, _usage, counted, blockMs) => settleRequest(db.write, id, counted, blockMs),
});

beforeEach(async () => {
  await db.owner.query(WIPE);
  const { incidentId } = await insertRecording(db.owner, loadRecording("d10"));
  const ledger = new EvidenceLedger();
  const facts = (await collectFacts(db.read, incidentId, ledger))!;
  steps = [];
  runId = randomUUID();
  options = {
    db: db.read, facts, ledger, heuristic: heuristicReport(facts), limiter: limiter(WIDE), signal: new AbortController().signal,
    provider: new FakeProvider(() => ({})), onStep: async (step) => void steps.push(step),
  };
});

/** `replies` in order; the last one repeats. Checks after every run that no limit was exceeded. */
async function run(replies: Script | ReturnType<Script>[], change: Partial<InvestigateOptions> = {}) {
  const provider = new FakeProvider(typeof replies === "function" ? replies : (_request, n) => replies[Math.min(n, replies.length) - 1]);
  const result = await investigate({ ...options, provider, ...change });
  const used = await usedByRun(db.owner, runId);
  expect(used.requests).toBeLessThanOrEqual(4);
  expect(used.requests).toBe(provider.sent.length);
  expect(used.tokens).toBeLessThanOrEqual(20_000);
  const { rows } = await db.owner.query("SELECT 1 FROM ai_spend WHERE settled_at IS NULL");
  expect(rows).toHaveLength(0);
  return { ...result, sent: provider.sent.map((body) => JSON.parse(body)), used };
}
const issues = (minutesBefore = 60) => ({ toolCalls: [toolCall("get_issues", { service: "SVC2", minutesBefore })] });
const ready = { text: "ready" };
const good = { text: report() };
const fallback = (reason: string) => ({ status: "fallback", reason });

it("writes a report without tools when the evidence is enough", async () => {
  const { outcome, sent } = await run([ready, good]);
  expect(outcome).toMatchObject({ status: "completed", report: { category: "application_bug", confidence: "medium" } });
  expect(sent).toHaveLength(2);
  expect(sent[0]).toHaveProperty("tools");
  expect(sent[1]).toMatchObject({ response_format: { json_schema: { strict: true } } });
  expect(sent[1]).not.toHaveProperty("tools");
});

it("allows two rounds of tools, and then asks for the report with their results", async () => {
  const { outcome, sent } = await run([issues(60), issues(120), good]);
  expect(outcome.status).toBe("completed");
  expect(sent.map((body) => "tools" in body)).toEqual([true, true, false]);
  expect(steps.map(({ tool, isError }) => [tool, isError])).toEqual([["get_issues", false], ["get_issues", false]]);
  for (const step of steps) expect(sent[2].messages[1].content).toContain(step.output);
});

it("never sends a real ID, and marks evidence as data", async () => {
  const { sent } = await run([issues(), good]);
  const text = JSON.stringify(sent);
  expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/);
  expect(sent[0].messages[1].content).toMatch(/^<evidence>\n[\s\S]*\n<\/evidence>$/);
});

describe("when the report goes wrong", () => {
  it.each([
    ["no JSON", { text: "It was the deploy." }, "invalid_report"], ["an empty answer", { text: "" }, "invalid_report"], ["a refusal", { text: "I can't help with that." }, "invalid_report"],
    ["another shape", { text: '{"category":"database"}' }, "invalid_report"], ["a cut-off answer", { text: report().slice(0, 50), stop: "length" as const }, "report_too_long"],
    ["a generation the provider threw away", new ProviderError("invalid_output", "400"), "invalid_report"],
    ["tool calls instead", issues(), "invalid_report"], ["a server error", new ProviderError("unavailable", "503"), "provider_unavailable"],
    ["a timeout", new ProviderError("timeout", "x", { mayHaveCounted: true }), "provider_unavailable"],
  ])("%s twice gives the heuristic report, once is repeated", async (_name, bad, reason) => {
    const failed = await run([ready, bad, bad]);
    expect(failed.outcome).toEqual(fallback(reason));
    expect(failed.sent).toHaveLength(3);
    runId = randomUUID();
    const repeated = await run([ready, bad, good]);
    expect(repeated.outcome.status).toBe("completed");
    expect(repeated.sent[2].temperature).toBe(0);
  }, 15_000);

  it("a refused key isn't tried again", async () => {
    const early = await run([new ProviderError("rejected", "401")]);
    expect([early.outcome, early.sent.length]).toEqual([fallback("provider_rejected"), 1]);
    runId = randomUUID();
    const late = await run([ready, new ProviderError("rejected", "401")]);
    expect([late.outcome, late.sent.length]).toEqual([fallback("provider_rejected"), 2]);
  });

  it("false evidence is removed, and nothing left means insufficient_evidence", async () => {
    const { outcome } = await run([ready, { text: report({ claims: [{ text: "Invented", evidence: ["E77"] }] }) }]);
    expect(outcome).toMatchObject({ status: "completed", report: { category: "insufficient_evidence", claims: [], confidence: "low" } });
  });
});

describe("when a round of tools goes wrong", () => {
  it.each([
    ["cut off", { stop: "length" as const, text: "" }], ["thrown away", new ProviderError("invalid_output", "400")],
    ["unavailable", new ProviderError("unavailable", "500")],
  ])("%s: the report is written without it", async (_name, bad) => {
    const { outcome, sent } = await run([bad, good]);
    expect([outcome.status, sent.length]).toEqual(["completed", 2]);
  });

  it("wrong calls are answered with an error, and never run", async () => {
    const calls = [
      toolCall("delete_service", {}), toolCall("get_issues", "{not json"), toolCall("get_issues", { service: "SVC2", minutesBefore: 1e9 }),
      toolCall("get_issue_detail", { issue: "E1" }), toolCall("constructor", {}),
    ];
    const { outcome, sent } = await run([{ toolCalls: calls }, ready, good]);
    expect(outcome.status).toBe("completed");
    expect(steps.map(({ isError }) => isError)).toEqual([true, true, true, true, true]);
    // Every call gets an answer, or the provider would refuse the conversation.
    expect(sent[1].messages.filter(({ role }: { role: string }) => role === "tool").map((message: any) => message.tool_call_id)).toEqual(calls.map(({ id }) => id));
  });

  it("the same call twice runs once", async () => {
    await run([issues(), issues(), good]);
    expect(steps.map(({ output }) => output)[1]).toBe("You already have this result.");
  });
});

describe("limits", () => {
  it("a 429 waits for Retry-After and then goes on", async () => {
    const started = Date.now();
    const { outcome } = await run([ready, new ProviderError("rate_limited", "429", { retryAfterMs: 1200 }), good]);
    expect(outcome.status).toBe("completed");
    expect(Date.now() - started).toBeGreaterThanOrEqual(1150);
  });

  it("a 429 with a longer wait than the time that is left gives the heuristic report at once", async () => {
    const started = Date.now();
    const { outcome } = await run([ready, new ProviderError("rate_limited", "429", { retryAfterMs: 3_600_000 })]);
    expect(outcome).toEqual(fallback("rate_limited"));
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("no room today", async () => {
    const { outcome, sent } = await run([good], { limiter: limiter({ ...WIDE, requestsPerDay: 0 }) });
    expect([outcome, sent.length]).toEqual([fallback("daily_limit"), 0]);
  });

  it("no room in this minute, and no time to wait", async () => {
    const { outcome } = await run([good], { limiter: limiter({ ...WIDE, tokensPerMinute: 100 }) });
    expect(outcome).toEqual(fallback("minute_limit"));
  });

  it("an answer that never comes ends with the time of the run", async () => {
    const started = Date.now();
    const { outcome } = await run((_request, _n, signal) => never(signal), { wallTimeMs: 400 });
    expect(outcome).toEqual(fallback("time_limit"));
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it("skips the tools when only the time for the report is left", async () => {
    const { outcome, sent } = await run([good], { wallTimeMs: 100_000 });
    expect([outcome.status, sent.length]).toEqual(["completed", 1]);
  });

  it("goes straight to the report when tools would pass the target", async () => {
    await settleRequest(db.owner, ((await reserveRequest(db.owner, runId, 12_000, WIDE)) as { id: string }).id, 12_000);
    const provider = new FakeProvider(() => good);
    const { outcome } = await investigate({ ...options, provider });
    expect([outcome.status, provider.sent.length, "tools" in JSON.parse(provider.sent[0])]).toEqual(["completed", 1, false]);
    expect((await usedByRun(db.owner, runId)).tokens).toBeLessThanOrEqual(TARGET_TOKENS);
  });

  it("after a crash only what is left of the four requests", async () => {
    for (let n = 0; n < 4; n++) await reserveRequest(db.owner, runId, 100, WIDE);
    const provider = new FakeProvider(() => good);
    expect((await investigate({ ...options, provider })).outcome).toEqual(fallback("run_limit"));
    expect(provider.sent).toHaveLength(0);
  });

  it("stops at once when the process stops", async () => {
    const stop = new AbortController();
    const running = investigate({ ...options, signal: stop.signal, provider: new FakeProvider((_r, _n, signal) => never(signal)) });
    setTimeout(() => stop.abort(), 50);
    await expect(running).rejects.toMatchObject({ name: "AbortError" });
  });
});
