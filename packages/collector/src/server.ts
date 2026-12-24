import dotenv from "dotenv";
import path from "path";

// Load environment variables relative to this file's location BEFORE importing application dependencies
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

import { pool } from "./config/db";
import { redis } from "./config/redis";
import { logger } from "./config/logger";
import { warnIfPrivateTargetsAreOpen } from "./config/targets";
import { reloadSchedules, cleanupAll } from "./services/collectorService";

async function verifyConnections(): Promise<void> {
  try {
    await pool.query("SELECT 1");
    await redis.ping();
    logger.info("started successfully, connected to Redis and Postgres");
  } catch (error: any) {
    logger.error({ error: error.message || error }, "Failed to verify database or redis connections on startup");
    process.exit(1);
  }
}

async function start() {
  await verifyConnections();

  warnIfPrivateTargetsAreOpen();

  await reloadSchedules();

  const reloadInterval = setInterval(() => {
    reloadSchedules().catch((err) => {
      logger.error({ err }, "Error reloading schedules in loop");
    });
  }, 10000);

  const shutdown = async () => {
    logger.info("Graceful shutdown initiated...");
    clearInterval(reloadInterval);
    cleanupAll();
    
    try {
      await redis.quit();
      await pool.end();
      logger.info("Shutdown completed successfully.");
      process.exit(0);
    } catch (err) {
      logger.error({ err }, "Error during shutdown cleanup");
      process.exit(1);
    }
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

start().catch((error) => {
  logger.fatal({ error }, "Unhandled exception in main collector startup");
  process.exit(1);
});
