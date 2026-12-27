import { ChildProcess, spawn } from "child_process";
import { once } from "events";
import path from "path";
import Redis from "ioredis";
import { CHECKS_STREAM_NAME } from "@sentinel/shared";
import { runMigrations } from "../../../../api/src/db/migrate";
import { pool } from "../../config/db";
import { logger } from "../../config/logger";
import { redis as workerRedis } from "../../config/redis";

const PACKAGE = path.resolve(__dirname, "../../..");
const redis = new Redis(process.env.REDIS_URL as string);
let worker: ChildProcess | undefined;

function startWorker(step: string): ChildProcess {
  worker = spawn(
    process.execPath,
    ["-r", "ts-node/register/transpile-only", path.resolve(PACKAGE, "../../test-support/chaosWorker.js")],
    { cwd: PACKAGE, env: { ...process.env, KILL_STEP: step, KILL_AFTER: "3" }, stdio: ["ignore", "ignore", "inherit"] }
  );
  return worker;
}

beforeAll(async () => {
  logger.level = "silent";
  workerRedis.disconnect();
  await runMigrations(pool, path.resolve(__dirname, "../../../../api/src/db/migrations"));
  await pool.query("TRUNCATE services, jobs CASCADE");
  await redis.flushdb();
});

afterAll(async () => {
  worker?.kill("SIGKILL");
  redis.disconnect();
  await pool.end();
});

it("a worker killed at any step loses no check and repeats none", async () => {
  const PER_STEP = 5;
  const steps = ["read", "insert", "commit", "ack"];
  const { rows } = await pool.query("INSERT INTO services (name, url) VALUES ('s', 'http://localhost/') RETURNING id");
  const serviceId = rows[0].id;
  await pool.query("INSERT INTO alert_rules (service_id, type, config) VALUES ($1, 'consecutive_failures', '{\"count\": 1}')", [serviceId]);

  let sent = 0;
  for (const step of steps) {
    const { exitCode, signalCode } = await (async () => {
      const child = startWorker(step);
      const exit = once(child, "exit");
      for (let n = 0; n < PER_STEP; n++) {
        await redis.xadd(CHECKS_STREAM_NAME, "*", "payload", JSON.stringify({
          serviceId, checkedAt: new Date(Date.now() - 300_000 + sent++ * 1000).toISOString(), latencyMs: 5, success: false,
        }));
      }
      await exit;
      return child;
    })();
    expect(signalCode ?? exitCode).not.toBe(0);
  }

  startWorker("none");
  const deadline = Date.now() + 15_000;
  const total = PER_STEP * steps.length;
  for (;;) {
    const [pending] = (await redis.xpending(CHECKS_STREAM_NAME, "worker-group")) as [number];
    const stored = (await pool.query("SELECT count(*)::int AS n FROM checks")).rows[0].n;
    if (pending === 0 && stored === total) break;
    if (Date.now() > deadline) throw new Error(`${stored} of ${total} stored, ${pending} pending`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const { rows: rollups } = await pool.query("SELECT sum(total)::int AS total, sum(ok)::int AS ok FROM check_rollups_5m");
  expect(rollups).toEqual([{ total, ok: 0 }]);
  const { rows: opened } = await pool.query(
    `SELECT (SELECT count(*) FROM incidents)::int AS incidents, (SELECT count(*) FROM jobs WHERE queue = 'notifications')::int AS jobs,
            (SELECT count(*) FROM incident_events)::int AS events`
  );
  expect(opened[0]).toEqual({ incidents: 1, jobs: 1, events: 1 });
}, 90_000);
