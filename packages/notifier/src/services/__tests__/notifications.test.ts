import http from "http";
import path from "path";
import { AddressInfo } from "net";
import type Redis from "ioredis";
import type { Pool } from "pg";
import { enqueueJob, openIncident, resolveIncident, retryDelayMs } from "@sentinel/platform";
import { runMigrations } from "../../../../api/src/db/migrate";

type Reply = { status: number; headers?: Record<string, string>; hang?: boolean };
let reply: (body: string) => Reply | Promise<Reply>;
let received: Array<{ status: number; body: any }>;
const slack = http.createServer((req, res) => {
  let text = "";
  req.on("data", (chunk) => (text += chunk));
  req.on("end", async () => {
    const { status, headers, hang } = await reply(text);
    received.push({ status, body: JSON.parse(text) });
    if (!hang) res.writeHead(status, headers).end();
  });
});

let pool: Pool;
let redis: Redis;
let notifier: typeof import("../notifierService");
let slackChannel: typeof import("../../channels/slackChannel");
let cli: typeof import("../../scripts/notifications");
let stop: AbortController;
let loop: Promise<void> | undefined;
let serviceId: string;

beforeAll(async () => {
  await new Promise<void>((resolve) => slack.listen(0, "127.0.0.1", resolve));
  process.env.SLACK_WEBHOOK_URL = `http://127.0.0.1:${(slack.address() as AddressInfo).port}/hook/secret-part`;
  (await import("../../config/logger")).logger.level = "silent";
  ({ pool } = await import("../../config/db"));
  ({ redis } = await import("../../config/redis"));
  notifier = await import("../notifierService");
  slackChannel = await import("../../channels/slackChannel");
  cli = await import("../../scripts/notifications");
  await runMigrations(pool, path.resolve(__dirname, "../../../../api/src/db/migrations"));
});

beforeEach(async () => {
  received = [];
  reply = () => ({ status: 200 });
  await pool.query("TRUNCATE services, jobs CASCADE");
  const { rows } = await pool.query("INSERT INTO services (name, url) VALUES ('Check <out>', 'http://localhost/') RETURNING id");
  serviceId = rows[0].id;
  stop = new AbortController();
});

afterEach(async () => {
  stop.abort();
  await loop;
  loop = undefined;
});

afterAll(async () => {
  await pool.end();
  redis.disconnect();
  slack.closeAllConnections();
  await new Promise((resolve) => slack.close(resolve));
});

function start(options: Parameters<typeof notifier.runNotifier>[1] = {}) {
  loop = notifier.runNotifier(stop.signal, {
    retryDelayMs: () => 50, pollMs: { busy: 20, idle: 20 }, waitForOpenedMs: 30, ...options,
  });
}

async function open(summary = "3 failures in a row"): Promise<string> {
  const { rows } = await pool.query(
    "INSERT INTO alert_rules (service_id, type) VALUES ($1, 'consecutive_failures') RETURNING id", [serviceId]
  );
  return (await openIncident(pool, {
    serviceId, ruleId: rows[0].id, summary, rule: { type: "consecutive_failures", config: {}, recoveryCount: 1 }, evaluatedAt: null,
  }))!;
}

const deliveries = async () =>
  (await pool.query("SELECT event_key AS event, status, attempts, last_error AS error FROM notification_deliveries ORDER BY created_at, event_key")).rows;

async function until(condition: () => boolean | Promise<boolean>, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`Timed out. Deliveries: ${JSON.stringify(await deliveries())}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
const settled = async () => (await pool.query("SELECT 1 FROM jobs WHERE queue = 'notifications' AND status IN ('queued', 'running')")).rowCount === 0;
const text = (index: number) => JSON.stringify(received[index].body);

it("announces an incident and its recovery, in this order, each once", async () => {
  start();
  const id = await open();
  await until(() => received.length === 1);
  await resolveIncident(pool, id, "recovered");
  await until(settled);
  expect(received).toHaveLength(2);
  expect(text(0)).toContain("INCIDENT ALERT");
  expect(text(0)).toContain(id);
  // Slack would read < > as a link or a mention.
  expect(text(0)).toContain("Check &lt;out&gt;");
  expect(text(1)).toContain("INCIDENT RECOVERED");
  expect(await deliveries()).toEqual([
    { event: "opened", status: "sent", attempts: 1, error: null },
    { event: "resolved", status: "sent", attempts: 1, error: null },
  ]);
});

it("says so when an incident ended because its rule was switched off", async () => {
  start();
  const id = await open();
  await until(() => received.length === 1);
  await resolveIncident(pool, id, "rule_disabled");
  await until(settled);
  expect(text(1)).toContain("INCIDENT CLOSED");
  expect(text(1)).toContain("rule was disabled");
});

it("sends one combined message when the incident is over before it could be announced", async () => {
  await resolveIncident(pool, await open(), "recovered");
  start();
  await until(settled);
  expect(received).toHaveLength(1);
  expect(text(0)).toContain("INCIDENT OPENED AND RECOVERED");
  expect((await deliveries()).map(({ event, status }) => [event, status])).toEqual([["opened", "sent"], ["resolved", "sent"]]);
});

it("still announces a recovery that happens while the alert is being sent", async () => {
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => (release = resolve));
  let calls = 0;
  reply = async () => {
    if (++calls === 1) await blocked;
    return { status: 200 };
  };
  start();
  const id = await open();
  await until(() => calls === 1);
  await resolveIncident(pool, id, "recovered");
  await new Promise((resolve) => setTimeout(resolve, 150));
  expect(calls).toBe(1);
  release();
  await until(settled);
  expect(text(0)).toContain("INCIDENT ALERT");
  expect(text(1)).toContain("INCIDENT RECOVERED");
});

it("delivers everything after an outage of the channel", async () => {
  let down = true;
  reply = () => ({ status: down ? 503 : 200 });
  start();
  const first = await open();
  await open("another");
  await until(async () => (await deliveries()).every(({ attempts }) => attempts >= 2));
  expect((await deliveries())[0]).toMatchObject({ status: "pending", error: "Slack answered 503" });
  await resolveIncident(pool, first, "recovered");
  down = false;
  await until(settled);
  expect((await deliveries()).map(({ status }) => status)).toEqual(["sent", "sent", "sent"]);
  expect(received.filter(({ status }) => status === 200)).toHaveLength(2);
});

it("a failed delivery is visible, and the recovery is still announced", async () => {
  reply = (body) => ({ status: body.includes("ALERT") ? 404 : 200 });
  start();
  const id = await open();
  await until(settled);
  expect(await deliveries()).toEqual([{ event: "opened", status: "failed", attempts: 1, error: "Slack answered 404" }]);
  await resolveIncident(pool, id, "recovered");
  await until(settled);
  expect((await deliveries())[1]).toMatchObject({ event: "resolved", status: "sent" });
});

it("counts a missing webhook URL as a failure", async () => {
  const url = process.env.SLACK_WEBHOOK_URL;
  process.env.SLACK_WEBHOOK_URL = "";
  try {
    start();
    await open();
    await until(settled);
    expect((await deliveries())[0]).toMatchObject({ status: "failed", error: "SLACK_WEBHOOK_URL is not set" });
  } finally {
    process.env.SLACK_WEBHOOK_URL = url;
  }
});

it("combines what exceeds 20 messages a minute into one summary", async () => {
  for (let n = 0; n < 45; n++) await open(`incident ${n}`);
  start();
  await until(settled);
  expect(received).toHaveLength(20);
  expect(text(19)).toContain("26 more incident updates");
  expect((await deliveries()).every(({ status }) => status === "sent")).toBe(true);

  // The next one waits until the minute is over.
  await open("later");
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(received).toHaveLength(20);
});

it("ignores an incident whose service was deleted", async () => {
  await open();
  await pool.query("DELETE FROM services");
  start();
  await until(settled);
  expect(received).toEqual([]);
});

describe("What Slack answers", () => {
  const send = (timeoutMs = 300) => new slackChannel.SlackChannel(timeoutMs).send({ text: "hello" });

  it.each([
    [500, {}, { ok: false, permanent: false, error: "Slack answered 500", retryAfterMs: 0 }],
    [429, { "Retry-After": "120" }, { ok: false, permanent: false, error: "Slack answered 429", retryAfterMs: 120_000 }],
    [429, { "Retry-After": "soon" }, { ok: false, permanent: false, error: "Slack answered 429", retryAfterMs: 0 }],
    [429, { "Retry-After": "999999" }, { ok: false, permanent: false, error: "Slack answered 429", retryAfterMs: 3_600_000 }],
    [400, {}, { ok: false, permanent: true, error: "Slack answered 400", retryAfterMs: 0 }],
    [302, { Location: "/elsewhere" }, { ok: false, permanent: true, error: "Slack answered 302", retryAfterMs: 0 }],
    [204, {}, { ok: true }],
  ])("%i %j", async (status, headers, expected) => {
    reply = () => ({ status, headers: headers as Record<string, string> });
    expect(await send()).toEqual(expected);
  });

  it("a date in Retry-After", async () => {
    reply = () => ({ status: 429, headers: { "Retry-After": new Date(Date.now() + 90_000).toUTCString() } });
    const result = (await send()) as { retryAfterMs: number };
    expect(result.retryAfterMs).toBeGreaterThan(80_000);
    expect(result.retryAfterMs).toBeLessThanOrEqual(90_000);
  });

  it("no answer, or no connection, can be tried again, and never shows the URL", async () => {
    reply = () => ({ status: 200, hang: true });
    expect(await send(100)).toEqual({ ok: false, permanent: false, error: "Slack did not answer in time", retryAfterMs: 0 });
    const url = process.env.SLACK_WEBHOOK_URL;
    const closed = http.createServer().listen(0, "127.0.0.1");
    await new Promise((resolve) => closed.once("listening", resolve));
    const { port } = closed.address() as AddressInfo;
    await new Promise((resolve) => closed.close(resolve));
    process.env.SLACK_WEBHOOK_URL = `http://127.0.0.1:${port}/hook/secret-part`;
    const refused = await send();
    process.env.SLACK_WEBHOOK_URL = url;
    expect(refused).toEqual({ ok: false, permanent: false, error: "Slack can't be reached (ECONNREFUSED)", retryAfterMs: 0 });
  });
});

describe("Command line", () => {
  const run = async (...args: string[]) => {
    const lines: string[] = [];
    return { code: await cli.run(args, (line) => lines.push(line), 3000), output: lines.join("\n") };
  };

  it("lists failed notifications and sends them again", async () => {
    reply = () => ({ status: 403 });
    start();
    const id = await open();
    await until(settled);
    const listed = await run("failed");
    expect(listed.output).toContain(id);
    expect(listed.output).toContain("Slack answered 403");
    reply = () => ({ status: 200 });
    expect((await run("retry", "--all")).output).toContain("1 notification");
    await until(settled);
    expect((await deliveries())[0]).toMatchObject({ status: "sent" });
    expect((await run("failed")).output).toBe("No failed notifications");
  });

  it("sends a test message and reports the result", async () => {
    start();
    expect(await run("test")).toEqual({ code: 0, output: "Slack accepted the test message" });
    expect(text(0)).toContain("test message");
    reply = () => ({ status: 404 });
    expect(await run("test")).toEqual({ code: 1, output: "Failed: Slack answered 404" });
  });

  it("explains itself on a wrong call", async () => {
    expect((await run("unknown")).code).toBe(1);
  });
});

it("a real retry would come after 15 to 30 seconds", () => {
  expect(retryDelayMs(1)).toBeGreaterThanOrEqual(15_000);
  expect(retryDelayMs(1)).toBeLessThanOrEqual(30_000);
});

it("ignores a job it doesn't understand, and says so", async () => {
  await enqueueJob(pool, { queue: "notifications", payload: { event: "unknown", channel: "slack" } });
  start();
  await until(settled);
  const { rows } = await pool.query("SELECT status, last_error FROM jobs");
  expect(rows).toEqual([{ status: "dead", last_error: "Unknown kind of notification" }]);
});

describe("What a model found", () => {
  const report = (change = {}) => ({
    category: "bad_deploy", categoryEvidence: ["E1"], summary: "SUMMARY-TEXT", confidence: "medium", alternatives: [], nextSteps: [], missingEvidence: [],
    claims: [{ text: "Version 7 came 2 min before <!channel> https://evil.example/x?a=1", evidence: ["E1"] }, { text: "UNPROVEN", evidence: [] }], ...change,
  });
  async function announce(change = {}, status = "completed"): Promise<void> {
    const incidentId = await open();
    const { rows } = await pool.query("INSERT INTO investigations (incident_id, trigger, status, report) VALUES ($1, 'auto', $2, $3) RETURNING id", [incidentId, status, JSON.stringify(report(change))]);
    await pool.query("DELETE FROM jobs");
    await enqueueJob(pool, { queue: "notifications", payload: { event: "investigated", channel: "slack", incidentId, investigationId: rows[0].id } });
    start();
    await until(settled);
  }

  it("is sent as checked claims, without links, mentions or the free summary", async () => {
    await announce();
    expect(received).toHaveLength(1);
    expect(text(0)).toContain("Likely cause: a deploy (Check &lt;out&gt;)");
    expect(text(0)).toContain("Written by AI, may be wrong");
    expect(text(0)).toContain("Version 7 came 2 min before &lt;!channel&gt; [link]");
    for (const hidden of ["evil.example", "SUMMARY-TEXT", "UNPROVEN", "<!channel>"]) expect(text(0)).not.toContain(hidden);
  });

  it.each([[{ confidence: "low" }, "completed"], [{ claims: [] }, "completed"], [{}, "fallback"]])("is not sent for %j, %s", async (change, status) => {
    await announce(change, status);
    expect(received).toHaveLength(0);
  });
});
