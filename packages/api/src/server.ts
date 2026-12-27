import dotenv from "dotenv";
import path from "path";
import http from "http";

// Load environment variables relative to this file's location BEFORE importing application dependencies
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

import { aiDatabasePassword, pause, startOpsServer } from "@sentinel/platform";
import app from "./app";
import { env, isProduction } from "./config/env";
import { logger } from "./config/logger";
import { pool } from "./config/db";
import { redis } from "./config/redis";
import { warnIfPrivateTargetsAreOpen } from "./config/targets";
import { startLiveUpdates } from "./liveUpdates";
import { flushRequestStats, startRequestStats } from "./services/requestStats";
import { setUpAiRoles } from "./db/aiRoles";
import { assertMigrated, runMigrations } from "./db/migrate";
import { assertNoPublishedPassword, ensureFirstAdmin } from "./services/accountsService";

/** Docker ends a container 10 seconds after asking it to stop. */
const SHUTDOWN_WAIT_MS = 8000;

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

    const liveUpdates = await startLiveUpdates(server);
    startRequestStats();
    await startOpsServer({
      port: 9101,
      logger,
      checks: { postgres: () => pool.query("SELECT 1"), redis: () => redis.ping() },
    });

    // Finishes the requests it has, while nginx sends new ones to another API if there is one.
    const shutdown = async () => {
      logger.info("Finishing the current requests before stopping");
      server.closeIdleConnections();
      await Promise.race([liveUpdates.close(), pause(SHUTDOWN_WAIT_MS)]);
      await flushRequestStats();
      process.exit(0);
    };
    process.once("SIGTERM", shutdown);
    process.once("SIGINT", shutdown);

    server.listen(env.PORT, () => {
      logger.info({ port: env.PORT, service: "api" }, "API server & Socket.io server started");
    });
  } catch (error: any) {
    logger.fatal({ error: error.message || error }, "Failed to start API server");
    process.exit(1);
  }
}

start();
