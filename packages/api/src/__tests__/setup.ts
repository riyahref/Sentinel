import { runMigrations } from "../db/migrate";
import { pool } from "../config/db";
import { redis } from "../config/redis";
import { ensureFirstAdmin } from "../services/accountsService";

// test-support/globalSetup.js has already checked that both servers are disposable.

beforeAll(async () => {
  await runMigrations(pool);
});

beforeEach(async () => {
  await pool.query("TRUNCATE services, error_events, users, alert_rules, incidents, audit_log CASCADE;");
  await redis.flushdb();
  await ensureFirstAdmin();
});

afterAll(async () => {
  redis.disconnect();
  await pool.end();
});
