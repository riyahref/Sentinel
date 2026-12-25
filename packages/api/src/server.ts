import dotenv from "dotenv";
import path from "path";
import http from "http";

// Load environment variables relative to this file's location BEFORE importing application dependencies
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

import { aiDatabasePassword, startOpsServer } from "@sentinel/platform";
import app from "./app";
import { env, isProduction } from "./config/env";
import { logger } from "./config/logger";
import { pool } from "./config/db";
import { redis } from "./config/redis";
import { warnIfPrivateTargetsAreOpen } from "./config/targets";
import { startLiveUpdates } from "./liveUpdates";
import { startRequestStats } from "./services/requestStats";
import { setUpAiRoles } from "./db/aiRoles";
import { assertMigrated, runMigrations } from "./db/migrate";
import { assertNoPublishedPassword, ensureFirstAdmin } from "./services/accountsService";

async function verifyConnections(): Promise<void> {
  // Test PostgreSQL connection
  await pool.query("SELECT 1");

  // Test Redis connection
  await redis.ping();
}

async function start() {
  try {
    await verifyConnections();
    logger.info("started successfully, connected to Redis and Postgres");

    warnIfPrivateTargetsAreOpen();

    if (isProduction) {
      // A step of its own there, so several APIs never migrate and a failed migration stops the deploy.
      await assertMigrated(pool);
    } else {
      await runMigrations(pool);
      await setUpAiRoles(pool, aiDatabasePassword());
    }

    await ensureFirstAdmin();
    await assertNoPublishedPassword({ production: isProduction });

    const server = http.createServer(app);

    await startLiveUpdates(server);
    startRequestStats();
    await startOpsServer({
      port: 9101,
      logger,
      checks: { postgres: () => pool.query("SELECT 1"), redis: () => redis.ping() },
    });

    server.listen(env.PORT, () => {
      logger.info({ port: env.PORT, service: "api" }, "API server & Socket.io server started");
    });
  } catch (error: any) {
    logger.fatal({ error: error.message || error }, "Failed to start API server");
    process.exit(1);
  }
}

start();
