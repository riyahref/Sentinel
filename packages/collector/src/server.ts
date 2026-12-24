import dotenv from "dotenv";
import { once } from "events";
import path from "path";

// Load environment variables relative to this file's location BEFORE importing application dependencies
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

import { consumerName, describeError, startOpsServer } from "@sentinel/platform";
import { pool } from "./config/db";
import { redis } from "./config/redis";
import { logger } from "./config/logger";
import { warnIfPrivateTargetsAreOpen } from "./config/targets";
import { Collector } from "./services/collectorService";

async function start(): Promise<void> {
  await pool.query("SELECT 1");
  if (redis.status !== "ready") {
    await once(redis, "ready", { signal: AbortSignal.timeout(30_000) });
  }
  logger.info("started successfully, connected to Redis and Postgres");
  warnIfPrivateTargetsAreOpen();

  await startOpsServer({
    port: 9102,
    logger,
    checks: { postgres: () => pool.query("SELECT 1"), redis: () => redis.ping() },
  });

  const stop = new AbortController();
  const shutdown = () => {
    logger.info("Finishing the current checks before stopping");
    stop.abort();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  await new Collector({ name: consumerName("collector") }).run(stop.signal);

  redis.disconnect();
  await pool.end();
  logger.info("Stopped");
}

start().then(
  () => process.exit(0),
  (error) => {
    logger.fatal({ error: describeError(error) }, "The collector stopped");
    process.exit(1);
  }
);
