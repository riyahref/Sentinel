import dotenv from "dotenv";
import path from "path";

// Load environment variables relative to this file's location BEFORE importing application dependencies
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

import { describeError, startOpsServer } from "@sentinel/platform";
import { pool } from "./config/db";
import { redis } from "./config/redis";
import { logger } from "./config/logger";
import { runMaintenance } from "./services/maintenance";
import { runWorkerLoop } from "./services/workerService";

async function start(): Promise<void> {
  await pool.query("SELECT 1");
  await redis.ping();
  logger.info("started successfully, connected to Redis and Postgres");

  await startOpsServer({
    port: 9103,
    logger,
    checks: { postgres: () => pool.query("SELECT 1"), redis: () => redis.ping() },
  });

  const stop = new AbortController();
  const shutdown = () => {
    logger.info("Finishing the current work before stopping");
    stop.abort();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  await Promise.all([runWorkerLoop(stop.signal), runMaintenance(stop.signal)]);

  redis.disconnect();
  await pool.end();
  logger.info("Stopped");
}

start().then(
  () => process.exit(0),
  (error) => {
    logger.fatal({ error: describeError(error) }, "The worker stopped");
    process.exit(1);
  }
);
