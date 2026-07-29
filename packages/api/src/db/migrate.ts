import fs from "fs";
import path from "path";
import { Pool } from "pg";

export async function runMigrations(pool: Pool, migrationsPath?: string): Promise<void> {
  let dir = migrationsPath;
  if (!dir) {
    const candidatePaths = [
      path.resolve(__dirname, "migrations"),
      path.resolve(__dirname, "../../../api/src/db/migrations"),
      path.resolve(__dirname, "../../api/src/db/migrations"),
      path.resolve(process.cwd(), "packages/api/src/db/migrations"),
      path.resolve(process.cwd(), "src/db/migrations"),
    ];
    for (const p of candidatePaths) {
      if (fs.existsSync(p)) {
        dir = p;
        break;
      }
    }
  }

  if (!dir) {
    throw new Error("Could not find database migrations directory");
  }

  const files = fs.readdirSync(dir).sort();
  for (const file of files) {
    if (file.endsWith(".sql")) {
      const filePath = path.join(dir, file);
      const sql = fs.readFileSync(filePath, "utf-8");
      await pool.query(sql);
    }
  }
}
