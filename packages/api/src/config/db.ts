import { createDatabasePool } from "@sentinel/platform";
import { requireDatabaseUrl } from "./databaseUrl";
import { logger } from "./logger";

export { isDatabaseUnavailable } from "@sentinel/platform";

export const pool = createDatabasePool(requireDatabaseUrl(), logger, {
  // Compiling a statement took longer than running it: 0.4 of 0.8 seconds for the service list.
  options: "-c jit=off",
});
