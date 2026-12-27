import path from "path";
import Redis from "ioredis";
import { CHECKS_STREAM_NAME, ERRORS_STREAM_NAME } from "@sentinel/shared";
import { listDeadLetters } from "@sentinel/platform";
import { runMigrations } from "../../../../api/src/db/migrate";
import { pool } from "../../config/db";
import { logger } from "../../config/logger";
import { redis as workerRedis } from "../../config/redis";
import { runWorkerLoop } from "../workerService";

const redis = new Redis(process.env.REDIS_URL as string);
const FAST = { consumer: "alive", blockMs: 50, claimIntervalMs: 50, claimIdleMs: 200, outageDelayMs: { min: 20, max: 50 } };

let stop: AbortController;
let loop: Promise<void>;
let serviceId: string;

beforeAll(async () => {
  logger.level = "silent";
  await runMigrations(pool, path.resolve(__dirname, "../../../../api/src/db/migrations"));
});

beforeEach(async () => {
  await pool.query("TRUNCATE services CASCADE");
  await redis.flushdb();
  const { rows } = await pool.query("INSERT INTO services (name, url) VALUES ('s', 'http://localhost/') RETURNING id");
  serviceId = rows[0].id;
  stop = new AbortController();
});

afterEach(async () => {
  stop.abort();
  await loop;
});

afterAll(async () => {
  redis.disconnect();
  workerRedis.disconnect();
  await pool.end();
});

const sendCheck = (n: number, change: object = {}) =>
  redis.xadd(CHECKS_STREAM_NAME, "*", "payload", JSON.stringify({
    serviceId, checkedAt: new Date(Date.now() - 60_000 + n * 1000).toISOString(), latencyMs: 5, success: true, ...change,
  }));

const stored = async () => (await pool.query("SELECT count(*)::int AS n FROM checks")).rows[0].n as number;
const pending = async (stream = CHECKS_STREAM_NAME) => ((await redis.xpending(stream, "worker-group")) as [number])[0];

async function until(condition: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for the condition");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

it("E7: stores a check that a dead worker had read", async () => {
  await sendCheck(1);
  await redis.xgroup("CREATE", CHECKS_STREAM_NAME, "worker-group", "0");
  await redis.xreadgroup("GROUP", "worker-group", "dead", "STREAMS", CHECKS_STREAM_NAME, ">");
  loop = runWorkerLoop(stop.signal, FAST);
  await until(async () => (await stored()) === 1 && (await pending()) === 0);
});

it("E9: stores a check whose first insert failed", async () => {
  await pool.query("ALTER TABLE checks RENAME TO checks_away");
  loop = runWorkerLoop(stop.signal, FAST);
  await sendCheck(1);
  await until(async () => (await redis.xlen(CHECKS_STREAM_NAME)) === 1 && (await pending()) === 1);
  await pool.query("ALTER TABLE checks_away RENAME TO checks");
  await until(async () => (await stored()) === 1 && (await pending()) === 0);
});

it("moves a check that can never be stored to the dead letters, and stores the next ones", async () => {
  await sendCheck(1, { serviceId: "not a uuid" });
  await redis.xadd(ERRORS_STREAM_NAME, "*", "payload", '{"serviceId":17}');
  await sendCheck(2);
  loop = runWorkerLoop(stop.signal, FAST);
  await until(async () => (await stored()) === 1 && (await pending()) === 0 && (await pending(ERRORS_STREAM_NAME)) === 0);
  expect(await listDeadLetters(redis, CHECKS_STREAM_NAME)).toHaveLength(1);
  expect(await listDeadLetters(redis, ERRORS_STREAM_NAME)).toHaveLength(1);
});
