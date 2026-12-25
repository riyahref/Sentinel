/** Applies pending migrations and exits. Production runs it as a step of its own, before the API starts. */
import dotenv from "dotenv";
import path from "path";
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

import { Pool } from "pg";
import { aiDatabasePassword } from "@sentinel/platform";
import { requireDatabaseUrl } from "../config/databaseUrl";
import { setUpAiRoles } from "../db/aiRoles";
import { runMigrations } from "../db/migrate";

async function main() {
  // Before anything is changed, so a missing setting leaves the old version running.
  const aiPassword = aiDatabasePassword();
  const pool = new Pool({ connectionString: requireDatabaseUrl(), max: 1 });
  try {
    await runMigrations(pool);
    await setUpAiRoles(pool, aiPassword);
    console.log("The database is up to date.");
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(`Failed: ${error.message}`);
  process.exit(1);
});
