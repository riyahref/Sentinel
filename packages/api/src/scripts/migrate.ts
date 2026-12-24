/** Applies pending migrations and exits. Production runs it as a step of its own, before the API starts. */
import dotenv from "dotenv";
import path from "path";
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

import { Pool } from "pg";
import { requireDatabaseUrl } from "../config/databaseUrl";
import { runMigrations } from "../db/migrate";

async function main() {
  const pool = new Pool({ connectionString: requireDatabaseUrl(), max: 1 });
  try {
    await runMigrations(pool);
    console.log("The database is up to date.");
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(`Failed: ${error.message}`);
  process.exit(1);
});
