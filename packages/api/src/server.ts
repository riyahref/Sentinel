import dotenv from "dotenv";
import path from "path";
import http from "http";
import { Server as SocketIOServer } from "socket.io";

// Load environment variables relative to this file's location BEFORE importing application dependencies
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

import app from "./app";
import { env, isProduction } from "./config/env";
import { logger } from "./config/logger";
import { pool } from "./config/db";
import { redis } from "./config/redis";
import { warnIfPrivateTargetsAreOpen } from "./config/targets";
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
    }

    await ensureFirstAdmin();
    await assertNoPublishedPassword({ production: isProduction });

    const server = http.createServer(app);

    // Attach Socket.io server with CORS support
    const io = new SocketIOServer(server, {
      cors: {
        origin: "*",
        methods: ["GET", "POST"],
      },
    });

    io.on("connection", (socket) => {
      logger.info({ socketId: socket.id }, "Dashboard WebSockets client connected");
      socket.on("disconnect", () => {
        logger.info({ socketId: socket.id }, "Dashboard WebSockets client disconnected");
      });
    });

    /**
     * REDIS PUB/SUB BRIDGE EXPLANATION:
     * --------------------------------------------------------------------------------------
     * Sentinel's architecture separates heavy background work (Worker process) from the REST API.
     * The Worker service consumes check results and evaluates alert rules asynchronously.
     * When the Worker detects a service check or status change, it publishes an event over Redis Pub/Sub
     * on the channel "service:status_changed".
     *
     * The API server below subscribes to this Redis Pub/Sub channel. Whenever a message arrives from
     * Redis, the API server immediately re-emits it over WebSockets via Socket.io to all connected
     * dashboard frontend clients ("service:status_changed"). This allows the Next.js UI to react and update
     * service status badges live in real-time with zero manual page refreshes.
     * --------------------------------------------------------------------------------------
     */
    const pubSubSubscriber = redis.duplicate();
    await pubSubSubscriber.subscribe("service:status_changed");
    logger.info("API subscribed to Redis Pub/Sub channel 'service:status_changed'");

    pubSubSubscriber.on("message", (channel, message) => {
      if (channel === "service:status_changed") {
        try {
          const payload = JSON.parse(message);
          io.emit("service:status_changed", payload);
          logger.info({ serviceId: payload.serviceId }, "Re-emitted Redis Pub/Sub event over Socket.io");
        } catch (err: any) {
          logger.error({ err, message }, "Error parsing Pub/Sub message for Socket.io re-emission");
        }
      }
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
