import dotenv from "dotenv";
import path from "path";

// Load root .env file dynamically BEFORE app modules import env
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

import { INVESTIGATION_CHANGED_CHANNEL } from "@sentinel/shared";
import { describeError, startOpsServer } from "@sentinel/platform";
import { readPool, writePool } from "./config/db";
import { env } from "./config/env";
import { logger } from "./config/logger";
import { redis } from "./config/redis";
import { GroqProvider } from "./model/groq";
import { runInvestigator } from "./services/investigationService";

async function start(): Promise<void> {
  await Promise.all([readPool.query("SELECT 1"), writePool.query("SELECT 1")]);
  const provider = env.aiEnabled && env.GROQ_API_KEY ? new GroqProvider(env.GROQ_API_KEY, env.GROQ_MODEL, env.GROQ_BASE_URL) : null;
  logger.info(
    provider ? { model: provider.model, ...env.limits } : {},
    provider ? "Started. Services with AI switched on are investigated with a model" : "Started without a model. Every incident gets the report of fixed rules"
  );
  if (env.aiEnabled && !env.GROQ_API_KEY) logger.warn("AI_ENABLED is set, but GROQ_API_KEY isn't");

  redis.on("error", () => {});
  await startOpsServer({
    port: 9105,
    logger,
    checks: { postgres: () => writePool.query("SELECT 1"), evidence: () => readPool.query("SELECT 1") },
  });

  const stop = new AbortController();
  const shutdown = () => {
    logger.info("Finishing the current work before stopping");
    stop.abort();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  await runInvestigator(stop.signal, {
    readPool,
    writePool,
    provider,
    disabledReason: env.aiEnabled ? "no_key" : "ai_disabled",
    limits: env.limits,
    logger,
    publish: (change) => void redis.publish(INVESTIGATION_CHANGED_CHANNEL, JSON.stringify(change)).catch(() => logger.warn("An open dashboard may show an old state until it reloads")),
  });

  redis.disconnect();
  await Promise.all([readPool.end(), writePool.end()]);
  logger.info("Stopped");
}

start().then(
  () => process.exit(0),
  (error) => {
    logger.fatal({ error: describeError(error) }, "The AI worker stopped");
    process.exit(1);
  }
);
