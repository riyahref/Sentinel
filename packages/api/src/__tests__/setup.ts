import { once } from "events";
import { runMigrations } from "../db/migrate";
import { pool } from "../config/db";
import { redis } from "../config/redis";
import { limitsRedis } from "../services/limits";
import { ensureFirstAdmin } from "../services/accountsService";

// test-support/globalSetup.js has already checked that both servers are disposable.

beforeAll(async () => {
  // Until it is connected, the limits would count in memory, which flushdb doesn't reset.
  if (limitsRedis.status !== "ready") {
    await once(limitsRedis, "ready");
  }
  await runMigrations(pool);
});

beforeEach(async () => {
  await pool.query("TRUNCATE services, error_events, users, alert_rules, incidents, runbooks, audit_log CASCADE;");
  await redis.flushdb();
  await ensureFirstAdmin();
});

afterAll(async () => {
  redis.disconnect();
  limitsRedis.disconnect();
  await pool.end();
});
