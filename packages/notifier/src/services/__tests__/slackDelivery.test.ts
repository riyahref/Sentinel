import http from "http";
import path from "path";
import { AddressInfo } from "net";
import Redis from "ioredis";
import { NOTIFICATIONS_STREAM_NAME } from "@sentinel/shared";
import type { Pool } from "pg";
import { runMigrations } from "../../../../api/src/db/migrate";

const statuses: number[] = [];
const received: Array<{ status: number; body: any }> = [];
const slack = http.createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    const status = statuses.shift() ?? 200;
    received.push({ status, body: JSON.parse(body) });
    res.writeHead(status).end();
  });
});

const stop = new AbortController();
let loop: Promise<void>;
let notifierRedis: Redis;
let pool: Pool;
// Separate from the notifier's client, whose blocking reads would delay these writes by up to 2s.
const redis = new Redis(process.env.REDIS_URL as string);

async function waitUntil(condition: () => boolean, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return true;
}

async function notify(incidentId: string): Promise<void> {
  await redis.xadd(
    NOTIFICATIONS_STREAM_NAME,
    "*",
    "payload",
    JSON.stringify({
      event: "incident_opened",
      incidentId,
      serviceId: "service-1",
      serviceName: "Checkout",
      ruleId: "rule-1",
      summary: "Checkout is failing",
      timestamp: new Date().toISOString(),
    })
  );
}

const mentions = (incidentId: string) => (request: { body: any }) =>
  JSON.stringify(request.body).includes(incidentId);

beforeAll(async () => {
  await new Promise<void>((resolve) => slack.listen(0, "127.0.0.1", resolve));
  process.env.SLACK_WEBHOOK_URL = `http://127.0.0.1:${(slack.address() as AddressInfo).port}/hook`;

  // Loaded here because the notifier reads its environment on import.
  ({ redis: notifierRedis } = await import("../../config/redis"));
  const { logger } = await import("../../config/logger");
  logger.level = "silent";
  ({ pool } = await import("../../config/db"));
  await runMigrations(pool, path.resolve(__dirname, "../../../../api/src/db/migrations"));
  const { runNotifier } = await import("../notifierService");
  // The real waits are 15 seconds and more.
  loop = runNotifier(stop.signal, { retryDelayMs: () => 100, pollMs: { busy: 20, idle: 20 } });
});

beforeEach(() => {
  statuses.length = 0;
  received.length = 0;
});

afterAll(async () => {
  stop.abort();
  await loop;
  await pool.end();
  notifierRedis.disconnect();
  redis.disconnect();
  await new Promise((resolve) => slack.close(resolve));
});

/** Workers from before Phase 1 write to this stream. This release still reads it. */
describe("Slack delivery of messages from the old stream", () => {
  it("posts an incident to the webhook", async () => {
    await notify("incident-ok");
    expect(await waitUntil(() => received.some(mentions("incident-ok")), 3000)).toBe(true);
  });

  it("attempts delivery when Slack is failing", async () => {
    statuses.push(500);
    await notify("incident-attempt");
    expect(await waitUntil(() => received.some(mentions("incident-attempt")), 3000)).toBe(true);
    expect(received[0].status).toBe(500);
  });

  it("E11: an alert still arrives after Slack returns 500 once", async () => {
    statuses.push(500);
    await notify("incident-retry");
    const accepted = () => received.some((r) => r.status === 200 && mentions("incident-retry")(r));
    expect(await waitUntil(accepted, 2000)).toBe(true);
  }, 15_000);
});
