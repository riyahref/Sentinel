import dotenv from "dotenv";
import path from "path";

// Load environment variables relative to this file's location BEFORE importing application dependencies
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

import { pool } from "./config/db";
import { redis } from "./config/redis";
import { logger } from "./config/logger";
import { initializeConsumerGroup, runWorkerLoop } from "./services/workerService";

const abortController = new AbortController();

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
  await initializeConsumerGroup();

  runWorkerLoop(abortController.signal).catch((err) => {
    logger.fatal({ err }, "Fatal error in worker ingestion loop");
    process.exit(1);
  });

  const shutdown = async () => {
    logger.info("Graceful shutdown initiated...");
    abortController.abort();
    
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
  logger.fatal({ error }, "Unhandled exception in main worker startup");
  process.exit(1);
});
