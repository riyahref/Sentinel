import { createDatabasePool } from "@sentinel/platform";
import { requireDatabaseUrl } from "./databaseUrl";
import { logger } from "./logger";

export { isDatabaseUnavailable } from "@sentinel/platform";

export const pool = createDatabasePool(requireDatabaseUrl(), logger);
