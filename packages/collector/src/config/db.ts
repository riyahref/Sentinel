import { createDatabasePool } from "@sentinel/platform";
import { env } from "./env";
import { logger } from "./logger";

export const pool = createDatabasePool(env.DATABASE_URL, logger, { statement_timeout: 10_000, query_timeout: 15_000, max: 3 });
