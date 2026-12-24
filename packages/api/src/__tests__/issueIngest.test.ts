import { once } from "events";
import { AddressInfo } from "net";
import request from "supertest";
import app from "../app";
import { pool } from "../config/db";
import { backfillIssues } from "../scripts/backfillIssues";
import { hashApiKey } from "../utils/crypto";

let serviceId: string;

async function createService(key: string): Promise<string> {
  const { rows } = await pool.query("INSERT INTO services (name, url) VALUES ($1, 'http://localhost/') RETURNING id", [key]);
  await pool.query("INSERT INTO service_api_keys (service_id, name, key_hash, scopes) VALUES ($1, 'default', $2, '{errors:write}')", [rows[0].id, hashApiKey(key)]);
  return rows[0].id;
}

const send = (body: object, key = "key-1") => request(app).post("/v1/errors").set("X-Sentinel-Key", key).send(body);
const trace = (message: string, line = 1, fn = "total") => `TypeError: ${message}\n    at ${fn} (/app/src/cart.ts:${line}:5)\n    at pay (/app/src/pay.ts:9:1)`;
const issues = async () => (await pool.query("SELECT *, event_count::int AS event_count FROM issues ORDER BY first_seen_at, title")).rows;
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

beforeEach(async () => {
  serviceId = await createService("key-1");
});

describe("Grouping on ingest", () => {
  it("answers as before, and with the issue", async () => {
    const occurredAt = minutesAgo(3);
    const { status, body } = await send({ message: "x is not a function", stackTrace: trace("x is not a function"), route: "/pay", occurredAt });
    expect(status).toBe(201);
    expect(body).toEqual({
      id: expect.any(String), service_id: serviceId, occurred_at: occurredAt, route: "/pay",
      message: "x is not a function", stack_trace: trace("x is not a function"), issueId: expect.any(String),
    });
    expect(await issues()).toEqual([
      expect.objectContaining({
        id: body.issueId, service_id: serviceId, title: "TypeError: x is not a function", culprit: "total (cart)", status: "open", event_count: 1,
        first_seen_at: new Date(occurredAt), last_seen_at: new Date(occurredAt), resolved_at: null, regressed_at: null, merged_into_id: null,
      }),
    ]);
    expect((await pool.query("SELECT issue_id, error_type, release FROM error_events")).rows).toEqual([{ issue_id: body.issueId, error_type: "TypeError", release: null }]);
  });

  it("puts the same bug into one issue, and another bug or service into another", async () => {
    await createService("key-2");
    const first = await send({ message: "Order 1 failed", stackTrace: trace("Order 1 failed", 10), occurredAt: minutesAgo(5) });
    const same = await send({ message: "Order 2 failed", stackTrace: trace("Order 2 failed", 12), occurredAt: minutesAgo(1) });
    const late = await send({ message: "Order 3 failed", stackTrace: trace("Order 3 failed"), occurredAt: minutesAgo(9) });
    const other = await send({ message: "Order 1 failed", stackTrace: trace("Order 1 failed", 10, "refund") });
    const elsewhere = await send({ message: "Order 1 failed", stackTrace: trace("Order 1 failed", 10) }, "key-2");
    expect(new Set([first, same, late].map((response) => response.body.issueId)).size).toBe(1);
    expect(new Set([first, other, elsewhere].map((response) => response.body.issueId)).size).toBe(3);
    const issue = (await issues()).find((row) => row.id === first.body.issueId);
    expect(issue).toMatchObject({ event_count: 3, title: "TypeError: Order 1 failed" });
    expect(issue.first_seen_at.toISOString()).toBe(late.body.occurred_at);
    expect(issue.last_seen_at.toISOString()).toBe(same.body.occurred_at);
  });

  it("50 parallel first events of one new error make one issue with 50 events", async () => {
    const answers = await Promise.all(Array.from({ length: 50 }, (_, n) => send({ message: `Order ${n} failed`, stackTrace: trace(`Order ${n} failed`) })));
    expect(answers.map((answer) => answer.status)).toEqual(Array(50).fill(201));
    expect(new Set(answers.map((answer) => answer.body.issueId)).size).toBe(1);
    expect((await issues()).map((issue) => issue.event_count)).toEqual([50]);
    expect((await pool.query("SELECT 1 FROM error_events WHERE issue_id IS NOT NULL")).rowCount).toBe(50);
  });

  it("deleting the service at the same time ends without a server error", async () => {
    await Promise.all(Array.from({ length: 5 }, () => send({ message: "warm" })));
    const [, ...answers] = await Promise.all([
      pool.query("DELETE FROM services WHERE id = $1", [serviceId]),
      ...Array.from({ length: 20 }, () => send({ message: "warm" })),
    ]);
    // 401 when the key is gone already, 404 when the service went after the key was read.
    for (const answer of answers) expect([201, 401, 404]).toContain(answer.status);
    expect(await issues()).toEqual([]);
  });
});

describe("Status", () => {
  const failed = (occurredAt?: string) => send({ message: "failed", occurredAt });
  const setStatus = (status: string, resolvedMinutesAgo: number | null) =>
    pool.query("UPDATE issues SET status = $1, resolved_at = now() - $2 * interval '1 minute'", [status, resolvedMinutesAgo]);

  it("a resolved issue that happens again is open and regressed", async () => {
    await failed();
    await setStatus("resolved", 1);
    await failed();
    expect(await issues()).toEqual([expect.objectContaining({ status: "open", event_count: 2, resolved_at: null, regressed_at: expect.any(Date) })]);
  });

  it("an event from before the resolution that arrives late changes only the count", async () => {
    await failed();
    await setStatus("resolved", 10);
    await failed(minutesAgo(60));
    expect(await issues()).toEqual([expect.objectContaining({ status: "resolved", event_count: 2, resolved_at: expect.any(Date), regressed_at: null })]);
  });

  it("an ignored issue stays ignored", async () => {
    await failed();
    await setStatus("ignored", null);
    await failed();
    expect(await issues()).toEqual([expect.objectContaining({ status: "ignored", event_count: 2, regressed_at: null })]);
  });
});

describe("Limits", () => {
  it("cuts and marks long values instead of refusing them", async () => {
    const answer = await send({
      message: "m".repeat(5000), stackTrace: `Error: m\n${"    at a (/app/src/a.ts:1:1)\n".repeat(30_000)}`.slice(0, 700_000),
      route: "/r".repeat(4000), release: "v".repeat(100), errorType: "T".repeat(300),
    });
    expect(answer.status).toBe(201);
    const { rows } = await pool.query("SELECT message, stack_trace, route, release, error_type FROM error_events");
    expect(Object.values(rows[0] as Record<string, string>).map((value) => [value.length, value.endsWith("[cut]")])).toEqual([
      [2000, true], [32_000, true], [2048, true], [64, true], [128, true],
    ]);
    expect((await issues())[0].title.length).toBeLessThanOrEqual(200);
  });

  it("stores the release and type a client sends", async () => {
    await send({ message: "x", release: " 1.4.2 ", errorType: "PaymentError" });
    expect((await pool.query("SELECT release, error_type FROM error_events")).rows).toEqual([{ release: "1.4.2", error_type: "PaymentError" }]);
  });

  it("ignores a release or type that isn't text, because older clients could send any field", async () => {
    expect((await send({ message: "x", release: 12, errorType: { a: 1 } })).status).toBe(201);
    expect((await pool.query("SELECT release, error_type FROM error_events")).rows).toEqual([{ release: null, error_type: null }]);
  });

  it("keeps an error with zero bytes", async () => {
    expect((await send({ message: "a\u0000b", stackTrace: "\u0000", route: "/\u0000" })).body.message).toBe("a\uFFFDb");
  });

  it("answers 400 to a time that can't be stored, 413 to more than 1 MB, and asks for the key before reading", async () => {
    expect((await send({ message: "x", occurredAt: "0000-01-01T00:00:00Z" })).status).toBe(400);
    expect((await send({ message: "x".repeat(1_100_000) })).status).toBe(413);
    // Not JSON, which nobody notices without a valid key.
    const post = (key: string) => request(app).post("/v1/errors").set("X-Sentinel-Key", key).type("json").send("{");
    expect((await post("wrong")).status).toBe(401);
    expect((await post("key-1")).status).toBe(400);
    expect(await issues()).toEqual([]);
  });

  it("groups a hostile stack of 32,000 characters in time", async () => {
    const started = Date.now();
    const hostile = `Error: ${"(".repeat(500)}\n${"    at (((((/a:1:1:1:1\n".repeat(1600)}`.slice(0, 32_000);
    expect((await send({ message: "'\"<?>/a1@".repeat(220), stackTrace: hostile })).status).toBe(201);
    expect(Date.now() - started).toBeLessThan(1500);
  });
});

it("stores what the SDK reports", async () => {
  const { createSentinelMiddleware } = require("../../../sentinel-sdk/src") as { createSentinelMiddleware: (config: object) => (...args: unknown[]) => void };
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const report = createSentinelMiddleware({ sentinelUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, apiKey: "key-1", release: "3.1.4" });
  report(new RangeError("Out of stock"), { originalUrl: "/buy" }, {}, () => {});
  let rows: unknown[] = [];
  for (let n = 0; n < 100 && rows.length === 0; n++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    rows = (await pool.query("SELECT message, route, release, error_type, issue_id FROM error_events")).rows;
  }
  server.closeAllConnections();
  server.close();
  expect(rows).toEqual([{ message: "Out of stock", route: "/buy", release: "3.1.4", error_type: "RangeError", issue_id: expect.any(String) }]);
});

describe("The backfill", () => {
  /** As Phase 1 stores them. */
  const store = (message: string, minutes: number) =>
    pool.query("INSERT INTO error_events (service_id, message, stack_trace, occurred_at) VALUES ($1, $2, $3, now() - $4 * interval '1 minute')", [serviceId, message, trace(message), minutes]);

  it("groups events without an issue like new ones, and can run again", async () => {
    const known = await send({ message: "Order 1 failed", stackTrace: trace("Order 1 failed") });
    await store("Order 2 failed", 30);
    await store("Order 3 failed", 90);
    await store("Card declined", 20);
    expect(await backfillIssues()).toEqual({ events: 3, issues: 1 });
    expect(await backfillIssues()).toEqual({ events: 0, issues: 0 });
    const rows = await issues();
    expect(rows.map((issue) => [issue.title, issue.event_count])).toEqual([["TypeError: Order 1 failed", 3], ["TypeError: Card declined", 1]]);
    expect(rows[0].id).toBe(known.body.issueId);
    expect((await pool.query("SELECT 1 FROM error_events WHERE issue_id IS NULL OR error_type IS NULL")).rowCount).toBe(0);
  });

  it("reopens a resolved issue only for an event after the resolution", async () => {
    await send({ message: "Order 1 failed", stackTrace: trace("Order 1 failed") });
    await pool.query("UPDATE issues SET status = 'resolved', resolved_at = now() - interval '10 minutes'");
    await store("Order 2 failed", 12);
    await backfillIssues();
    expect((await issues())[0]).toMatchObject({ status: "resolved", event_count: 2 });
    await store("Order 2 failed", 5);
    await backfillIssues();
    expect((await issues())[0]).toMatchObject({ status: "open", event_count: 3, regressed_at: expect.any(Date) });
  });

  it("two at once count every event once", async () => {
    for (let n = 0; n < 30; n++) await store(`Order ${n} failed`, n);
    const results = await Promise.all([backfillIssues(), backfillIssues()]);
    expect(results[0].events + results[1].events).toBe(30);
    expect((await issues()).map((issue) => issue.event_count)).toEqual([30]);
  });
});
