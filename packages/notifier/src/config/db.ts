import { createDatabasePool } from "@sentinel/platform";
import { env } from "./env";
import { logger } from "./logger";

export const pool = createDatabasePool(env.DATABASE_URL, logger, { statement_timeout: 30_000, query_timeout: 35_000 });
