import http from "http";
import path from "path";
import { AddressInfo } from "net";
import Redis from "ioredis";
import { CHECKS_STREAM_NAME, CheckResultInput } from "@sentinel/shared";
import { runMigrations } from "../../../../api/src/db/migrate";
import { pool } from "../../config/db";
import { logger } from "../../config/logger";
import { redis as collectorRedis } from "../../config/redis";
import { Collector } from "../collectorService";

/** A server to monitor, a clean database and collectors that stop after each test. */
export function setUpCollector() {
  const redis = new Redis(process.env.REDIS_URL as string);
  const context = {
    redis,
    pool,
    handler: ((_req, res) => res.writeHead(200).end()) as http.RequestListener,
    base: "",
    port: 0,
    start(name = "one"): Collector {
      const collector = new Collector({ name, tickMs: 50 });
      running.push(collector.run(stop.signal));
      return collector;
    },
    stop: async () => {
      stop.abort();
      await Promise.all(running);
    },
    /** Stores services directly, as rows from before the API checked URLs would be. They are due at once. */
    async addServices(urls: string[], { timeoutMs = 2000, intervalSeconds = 30, dueInSeconds = 0 } = {}): Promise<string[]> {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO services (name, url, timeout_ms, check_interval_seconds)
         SELECT 'target', url, $2, $3 FROM unnest($1::text[]) AS url RETURNING id`,
        [urls, timeoutMs, intervalSeconds]
      );
      await pool.query(
        "INSERT INTO check_schedules (service_id, next_check_at) SELECT id, now() + $2 * interval '1 second' FROM unnest($1::uuid[]) AS id",
        [rows.map(({ id }) => id), dueInSeconds]
      );
      return rows.map(({ id }) => id);
    },
    async results(): Promise<CheckResultInput[]> {
      return (await redis.xrange(CHECKS_STREAM_NAME, "-", "+")).map(([, fields]) => JSON.parse(fields[1]));
    },
  };
  const target = http.createServer((req, res) => context.handler(req, res));
  let stop = new AbortController();
  let running: Promise<void>[] = [];

  beforeAll(async () => {
    logger.level = "silent";
    await runMigrations(pool, path.resolve(__dirname, "../../../../api/src/db/migrations"));
    await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", resolve));
    context.port = (target.address() as AddressInfo).port;
    context.base = `http://127.0.0.1:${context.port}`;
  });

  beforeEach(async () => {
    context.handler = (_req, res) => res.writeHead(200).end();
    await pool.query("TRUNCATE services CASCADE");
    await redis.flushdb();
    stop = new AbortController();
    running = [];
  });

  afterEach(async () => {
    target.closeAllConnections();
    await context.stop();
  });

  afterAll(async () => {
    await new Promise((resolve) => target.close(resolve));
    redis.disconnect();
    collectorRedis.disconnect();
    await pool.end();
  });

  return context;
}

export async function until(what: string, condition: () => boolean | Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
