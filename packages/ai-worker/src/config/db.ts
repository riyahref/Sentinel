import { AI_READ_ROLE, AI_WRITE_ROLE, aiDatabaseUrl, createDatabasePool } from "@sentinel/platform";
import { env } from "./env";
import { logger } from "./logger";

/** Evidence only. Its role can't write, and can't read users, sessions or keys. */
export const readPool = createDatabasePool(aiDatabaseUrl(env.DATABASE_URL, AI_READ_ROLE, env.databasePassword), logger, {
  max: 4,
  statement_timeout: 2000,
  query_timeout: 5000,
});

/** The job queue, the results and the budget. */
export const writePool = createDatabasePool(aiDatabaseUrl(env.DATABASE_URL, AI_WRITE_ROLE, env.databasePassword), logger, {
  statement_timeout: 30_000,
  query_timeout: 35_000,
});
