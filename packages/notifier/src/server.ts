import dotenv from "dotenv";
import path from "path";

// Load root .env file dynamically BEFORE app modules import env
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

import { redis } from "./config/redis";
import { logger } from "./config/logger";
import { initializeNotifierConsumerGroup, runNotifierLoop } from "./services/notifierService";

const abortController = new AbortController();

async function start() {
  try {
    await redis.ping();
    logger.info("started successfully, connected to Redis");

    await initializeNotifierConsumerGroup();

    runNotifierLoop(abortController.signal).catch((err) => {
      logger.fatal({ err }, "Fatal error in notifier consumer loop");
      process.exit(1);
    });
  } catch (error: any) {
    logger.error({ error: error.message || error }, "Failed to verify Redis connection on startup");
    process.exit(1);
  }

  const shutdown = async () => {
    logger.info("Graceful shutdown initiated...");
    abortController.abort();

    try {
      await redis.quit();
      logger.info("Notifier shutdown completed successfully.");
      process.exit(0);
    } catch (err) {
      logger.error({ err }, "Error during notifier shutdown cleanup");
      process.exit(1);
    }
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

start().catch((error) => {
  logger.fatal({ error }, "Unhandled exception in main notifier startup");
  process.exit(1);
});
