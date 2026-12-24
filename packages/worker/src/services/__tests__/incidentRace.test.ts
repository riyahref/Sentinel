import path from "path";
import Redis from "ioredis";
import { Pool } from "pg";
import { CHECKS_STREAM_NAME } from "@sentinel/shared";
import { runMigrations } from "../../../../api/src/db/migrate";

const WORKERS = 3;
const SERVICES = 40;
const CHECKS_PER_SERVICE = 6;
const REPEATS = 20;

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const redis = new Redis(process.env.REDIS_URL as string);
const events = redis.duplicate();
const stop = new AbortController();
const workers: Array<{ loop: Promise<void>; pool: Pool; redis: Redis }> = [];

let evaluated = 0;
/** Redis channels ignore the database number, so events of suites running at the same time arrive here too. */
let ownServices: string[] = [];
let onEvaluated: () => void = () => {};

/** Each copy has its own database pool and Redis client, like a separate process. */
async function startWorker(): Promise<void> {
  let service!: typeof import("../workerService");
  let db!: typeof import("../../config/db");
  let cache!: typeof import("../../config/redis");
  let log!: typeof import("../../config/logger");
  jest.isolateModules(() => {
    log = require("../../config/logger");
    db = require("../../config/db");
    cache = require("../../config/redis");
    service = require("../workerService");
  });
  log.logger.level = "fatal";
  // Processes on other machines get different names from their host names.
  const consumer = `worker-${workers.length}`;
  workers.push({ loop: service.runWorkerLoop(stop.signal, { consumer }), pool: db.pool, redis: cache.redis });
}

/** The worker publishes this event after a check's rules were evaluated. */
function waitForEvaluations(count: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Only ${evaluated} of ${count} checks were evaluated`)),
      20_000
    );
    onEvaluated = () => {
      if (evaluated === count) {
        clearTimeout(timer);
        resolve();
      }
    };
  });
}

async function runOutage(): Promise<{ open: number; servicesWithDuplicates: number; notified: number }> {
  await pool.query("TRUNCATE services, jobs CASCADE");
  evaluated = 0;

  const { rows: services } = await pool.query<{ id: string }>(
    `INSERT INTO services (name, url)
     SELECT 'race ' || n, 'http://localhost/' || n FROM generate_series(1, $1::int) AS n RETURNING id`,
    [SERVICES]
  );
  ownServices = services.map(({ id }) => id);
  await pool.query(
    `INSERT INTO alert_rules (service_id, type, config)
     SELECT id, 'consecutive_failures', '{"count": 3}' FROM services`
  );

  const done = waitForEvaluations(SERVICES * CHECKS_PER_SERVICE);
  const start = Date.now() - CHECKS_PER_SERVICE * 30_000;
  const batch = redis.pipeline();
  for (const { id } of services) {
    // Checks of one service sit next to each other, so different workers handle them together.
    for (let n = 0; n < CHECKS_PER_SERVICE; n++) {
      batch.xadd(
        CHECKS_STREAM_NAME,
        "*",
        "payload",
        JSON.stringify({
          serviceId: id,
          checkedAt: new Date(start + n * 30_000).toISOString(),
          statusCode: 500,
          latencyMs: 5,
          success: false,
        })
      );
    }
  }
  await batch.exec();
  await done;

  const { rows } = await pool.query(
    `SELECT coalesce(sum(n), 0)::int AS open, count(*) FILTER (WHERE n > 1)::int AS duplicated
     FROM (SELECT count(*) AS n FROM incidents WHERE resolved_at IS NULL GROUP BY rule_id) AS per_rule`
  );
  const jobs = await pool.query("SELECT count(*)::int AS n FROM jobs WHERE payload->>'event' = 'opened'");
  return {
    open: rows[0].open,
    servicesWithDuplicates: rows[0].duplicated,
    notified: jobs.rows[0].n,
  };
}

const changes: Array<{ incidentId: string; serviceId: string; status: string }> = [];

beforeAll(async () => {
  await runMigrations(pool, path.resolve(__dirname, "../../../../api/src/db/migrations"));
  await redis.flushdb();
  await events.subscribe("service:status_changed", "incident:changed");
  events.on("message", (channel, message) => {
    // Not parsed, because another suite sends messages that aren't JSON.
    if (!ownServices.some((id) => message.includes(id))) return;
    if (channel === "incident:changed") {
      changes.push(JSON.parse(message));
      return;
    }
    evaluated++;
    onEvaluated();
  });
  for (let n = 0; n < WORKERS; n++) {
    await startWorker();
  }
});

afterAll(async () => {
  stop.abort();
  await Promise.all(workers.map((worker) => worker.loop));
  await Promise.all(workers.map((worker) => worker.pool.end()));
  workers.forEach((worker) => worker.redis.disconnect());
  events.disconnect();
  redis.disconnect();
  await pool.end();
});

describe("Incidents with several workers", () => {
  it("opens an incident for every failing service", async () => {
    const result = await runOutage();
    expect(result.open).toBe(SERVICES);
    // Open dashboards hear about each one.
    const announced = () => changes.filter(({ serviceId }) => ownServices.includes(serviceId));
    while (announced().length < SERVICES) await new Promise((resolve) => setTimeout(resolve, 10));
    const { rows } = await pool.query("SELECT id FROM incidents");
    expect(announced().map(({ incidentId, status }) => `${incidentId} ${status}`).sort()).toEqual(rows.map(({ id }) => `${id} open`).sort());
  }, 30_000);

  it(
    `E10: ${REPEATS} outages never open two incidents for one rule`,
    async () => {
      const results = [];
      for (let n = 0; n < REPEATS; n++) {
        results.push(await runOutage());
      }
      expect(results).toEqual(
        Array(REPEATS).fill({ open: SERVICES, servicesWithDuplicates: 0, notified: SERVICES })
      );
    },
    120_000
  );
});
