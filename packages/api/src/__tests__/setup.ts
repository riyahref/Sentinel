import { Pool } from "pg";
import { runMigrations } from "../db/migrate";

const defaultTestDbUrl = process.env.DATABASE_URL
  ? process.env.DATABASE_URL.includes("/sentinel_test")
    ? process.env.DATABASE_URL
    : process.env.DATABASE_URL.replace(/\/sentinel(\?.*)?$/, "/sentinel_test")
  : "postgres://postgres:Riya%40123@localhost:5432/sentinel_test";

const testDbUrl = process.env.TEST_DATABASE_URL || defaultTestDbUrl;

process.env.DATABASE_URL = testDbUrl;
process.env.JWT_SECRET = process.env.JWT_SECRET || "sentinel-test-jwt-secret-key-2026";
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || "sentinel-test-jwt-refresh-secret-key-2026";
process.env.PORT = process.env.PORT || "3000";
process.env.REDIS_URL = process.env.REDIS_URL || "redis://localhost:6379";

import { pool } from "../config/db";
import { ensureDefaultUser } from "../services/authService";

beforeAll(async () => {
  try {
    const urlObj = new URL(testDbUrl);
    const dbName = urlObj.pathname.replace(/^\//, "") || "sentinel_test";
    urlObj.pathname = "/postgres";
    const adminPool = new Pool({ connectionString: urlObj.toString() });
    const res = await adminPool.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
    if (res.rowCount === 0) {
      await adminPool.query(`CREATE DATABASE ${dbName}`);
    }
    await adminPool.end();
  } catch (err) {
    // Admin check optional if db is created by CI service
  }

  await runMigrations(pool);
});

beforeEach(async () => {
  await pool.query("TRUNCATE services, error_events, users, alert_rules, incidents CASCADE;");
  await ensureDefaultUser();
});

afterAll(async () => {
  // Keep pool open for sequential test files in same worker process
});
