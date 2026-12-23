import { runMigrations } from "../db/migrate";
import { pool } from "../config/db";
import { redis } from "../config/redis";
import { ensureDefaultUser } from "../services/authService";

// test-support/globalSetup.js has already checked that both servers are disposable.

beforeAll(async () => {
  await runMigrations(pool);
});

beforeEach(async () => {
  await pool.query("TRUNCATE services, error_events, users, alert_rules, incidents CASCADE;");
  await redis.flushdb();
  await ensureDefaultUser();
});

afterAll(async () => {
  redis.disconnect();
  await pool.end();
});
