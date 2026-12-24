import dotenv from "dotenv";
import path from "path";

// Load root .env file dynamically BEFORE app modules import env
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

import { describeError, startOpsServer } from "@sentinel/platform";
import { pool } from "./config/db";
import { redis } from "./config/redis";
import { logger } from "./config/logger";
import { runNotifier } from "./services/notifierService";

async function start(): Promise<void> {
  await pool.query("SELECT 1");
  await redis.ping();
  logger.info("started successfully, connected to Redis and Postgres");
  if (!process.env.SLACK_WEBHOOK_URL) {
    logger.warn("SLACK_WEBHOOK_URL is not set. Notifications will be recorded as failed");
  }

  await startOpsServer({
    port: 9104,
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

  await runNotifier(stop.signal);

  redis.disconnect();
  await pool.end();
  logger.info("Stopped");
}

start().then(
  () => process.exit(0),
  (error) => {
    logger.fatal({ error: describeError(error) }, "The notifier stopped");
    process.exit(1);
  }
);
