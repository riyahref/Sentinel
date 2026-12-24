import fs from "fs";
import path from "path";
import { Pool } from "pg";
import { runMigrations } from "../migrate";
import { createTestDatabase, migrationFiles, MIGRATIONS_DIR } from "./testDatabase";

/** A Phase 0 installation with checks, an open incident and API keys. */
describe("Migration 008 on a Phase 0 database", () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let pool: Pool;
  let before: Record<string, unknown[]>;
  const TABLES = ["users", "services", "checks", "error_events", "alert_rules", "incidents", "audit_log"];

  async function snapshot(): Promise<Record<string, unknown[]>> {
    const result: Record<string, unknown[]> = {};
    for (const table of TABLES) {
      result[table] = (await pool.query(`SELECT * FROM ${table} ORDER BY id`)).rows;
    }
    return result;
  }

  beforeAll(async () => {
    database = await createTestDatabase();
    pool = database.pool;
    const phase0 = fs.mkdtempSync(path.join(require("os").tmpdir(), "sentinel-phase0-"));
    for (const file of migrationFiles().filter((name) => name < "008")) {
      fs.copyFileSync(path.join(MIGRATIONS_DIR, file), path.join(phase0, file));
    }
    await runMigrations(pool, phase0);
    fs.rmSync(phase0, { recursive: true });
    await pool.query(`
      INSERT INTO users (email, password_hash, role) VALUES ('a@example.com', 'x', 'admin');
      INSERT INTO services (name, url, check_interval_seconds, api_key_hash) VALUES
        ('keyed', 'http://localhost/1', 30, 'hash-1'), ('slow', 'http://localhost/2', 86400, 'hash-2'),
        ('keyless', 'http://localhost/3', 30, NULL);
      INSERT INTO checks (service_id, checked_at, latency_ms, success, error_message)
        SELECT id, now() - n * interval '30 seconds', 5, false, 'Request failed (ECONNREFUSED)'
        FROM services, generate_series(1, 50) n;
      INSERT INTO error_events (service_id, occurred_at, message) SELECT id, now(), 'failed' FROM services;
      INSERT INTO alert_rules (service_id, type, config) SELECT id, 'consecutive_failures', '{"count": 3}' FROM services;
      INSERT INTO incidents (service_id, rule_id, summary, resolved_at)
        SELECT r.service_id, r.id, 'failing', CASE WHEN s.name = 'slow' THEN now() END
        FROM alert_rules r JOIN services s ON s.id = r.service_id;
    `);
    before = await snapshot();
    await runMigrations(pool);
  });

  afterAll(() => database.drop());

  it("keeps every existing value", async () => {
    const after = await snapshot();
    for (const table of TABLES) {
      expect(after[table]).toEqual(before[table].map((row) => expect.objectContaining(row as object)));
    }
  });

  it("schedules every service within the next minute", async () => {
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n, min(next_check_at) >= now() - interval '1 minute' AS not_old,
              max(next_check_at) <= now() + interval '1 minute' AS soon FROM check_schedules`
    );
    expect(rows[0]).toEqual({ n: 3, not_old: true, soon: true });
  });

  it("copies existing keys with permission to report errors only", async () => {
    const { rows } = await pool.query(
      "SELECT s.name AS service, k.name, key_hash, scopes, revoked_at FROM service_api_keys k JOIN services s ON s.id = service_id ORDER BY 1"
    );
    expect(rows).toEqual([
      { service: "keyed", name: "default", key_hash: "hash-1", scopes: ["errors:write"], revoked_at: null },
      { service: "slow", name: "default", key_hash: "hash-2", scopes: ["errors:write"], revoked_at: null },
    ]);
  });

  it("existing rules recover after one healthy check, as before", async () => {
    const { rows } = await pool.query("SELECT DISTINCT recovery_count, archived_at FROM alert_rules");
    expect(rows).toEqual([{ recovery_count: 1, archived_at: null }]);
  });

  it("E13: refuses to delete a rule that has incidents", async () => {
    await expect(pool.query("DELETE FROM alert_rules")).rejects.toThrow(/incidents_rule_id_fkey/);
  });

  it("refuses an archived rule that is enabled, and unknown scopes", async () => {
    await expect(pool.query("UPDATE alert_rules SET archived_at = now()")).rejects.toThrow(/archived_disabled/);
    await expect(pool.query("UPDATE service_api_keys SET scopes = '{admin}'")).rejects.toThrow(/scopes/);
    await expect(pool.query("UPDATE service_api_keys SET scopes = '{}'")).rejects.toThrow(/scopes/);
  });

  it("deleting a service still removes everything under it", async () => {
    await pool.query("INSERT INTO incident_events (incident_id, type, actor_type) SELECT id, 'opened', 'system' FROM incidents");
    await pool.query("INSERT INTO notification_deliveries (incident_id, channel, event_key) SELECT id, 'slack', 'opened' FROM incidents");
    await pool.query("DELETE FROM services");
    for (const table of ["checks", "alert_rules", "incidents", "incident_events", "notification_deliveries", "check_schedules", "service_api_keys"]) {
      expect([table, (await pool.query(`SELECT 1 FROM ${table}`)).rowCount]).toEqual([table, 0]);
    }
  });
});
