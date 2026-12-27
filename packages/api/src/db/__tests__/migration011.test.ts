import fs from "fs";
import os from "os";
import path from "path";
import { Pool } from "pg";
import { runMigrations } from "../migrate";
import { createTestDatabase, migrationFiles, MIGRATIONS_DIR } from "./testDatabase";

/** A Phase 3 installation with data in every table that Phase 4 touches. */
describe("Migration 011 on a Phase 3 database", () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let pool: Pool;
  let folder: string;
  let before: Record<string, unknown[]>;

  const snapshot = async (tables: string[]) => {
    const result: Record<string, unknown[]> = {};
    for (const table of tables) result[table] = (await pool.query(`SELECT * FROM ${table} t ORDER BY t::text`)).rows;
    return result;
  };

  beforeAll(async () => {
    database = await createTestDatabase();
    pool = database.pool;
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "sentinel-migrations-"));
    for (const file of migrationFiles().filter((name) => name < "011" && !name.startsWith("009"))) fs.copyFileSync(path.join(MIGRATIONS_DIR, file), path.join(folder, file));
    await runMigrations(pool, folder);
    await pool.query(`
      INSERT INTO users (email, password_hash, role) VALUES ('a@example.com', 'x', 'admin');
      INSERT INTO services (name, url, check_interval_seconds) VALUES ('one', 'http://localhost/1', 30), ('two', 'http://localhost/2', 60);
      INSERT INTO service_api_keys (service_id, name, key_hash, scopes) SELECT id, 'default', 'hash-' || name, '{errors:write}' FROM services;
      INSERT INTO check_schedules (service_id) SELECT id FROM services;
      INSERT INTO checks (service_id, checked_at, latency_ms, success) SELECT id, now() - n * interval '30 seconds', 5, true FROM services, generate_series(1, 50) n;
      INSERT INTO issues (service_id, title, event_count, first_seen_at, last_seen_at) SELECT id, 'failed', 3, now(), now() FROM services;
      INSERT INTO issue_fingerprints (service_id, algo_version, fingerprint, issue_id) SELECT service_id, 1, 'abc', id FROM issues;
      INSERT INTO error_events (service_id, issue_id, occurred_at, message, release) SELECT service_id, id, now(), 'failed', '1.0' FROM issues, generate_series(1, 3);
      INSERT INTO alert_rules (service_id, type, config) SELECT id, 'consecutive_failures', '{"count": 3}' FROM services;
      INSERT INTO incidents (service_id, rule_id, summary) SELECT service_id, id, 'down' FROM alert_rules;
      INSERT INTO incident_events (incident_id, type, actor_type) SELECT id, 'opened', 'system' FROM incidents;
      INSERT INTO notification_deliveries (incident_id, channel, event_key) SELECT id, 'slack', 'opened' FROM incidents;
      INSERT INTO jobs (queue, payload, dedupe_key) SELECT 'notifications', '{}', id::text FROM incidents;
      INSERT INTO audit_log (actor_type, action, target_type, target_id) VALUES ('system', 'x', 'service', '1');`);
    const { rows } = await pool.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'schema_migrations'");
    before = await snapshot(rows.map(({ tablename }) => tablename));
    fs.copyFileSync(path.join(MIGRATIONS_DIR, "011_investigations.sql"), path.join(folder, "011_investigations.sql"));
    await runMigrations(pool, folder);
  });

  afterAll(async () => {
    await database.drop();
    fs.rmSync(folder, { recursive: true });
  });

  it("keeps every row and value, and leaves AI off", async () => {
    const tables = Object.keys(before);
    expect(tables.filter((table) => before[table].length === 0)).toEqual(["sessions"]);
    const after = await snapshot(tables);
    for (const table of tables) {
      expect(after[table]).toHaveLength(before[table].length);
      expect(after[table]).toEqual(expect.arrayContaining(before[table].map((row) => expect.objectContaining(row as object))));
    }
    expect((await pool.query("SELECT DISTINCT ai_enabled FROM services")).rows).toEqual([{ ai_enabled: false }]);
  });

  it("gets 009 of phase 2 later, which keeps everything too", async () => {
    const { rows: names } = await pool.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'schema_migrations'");
    const tables = names.map(({ tablename }) => tablename);
    const phase4 = await snapshot(tables);
    await runMigrations(pool);
    expect(await snapshot(tables)).toEqual(phase4);
    expect((await pool.query("SELECT * FROM check_rollups_5m UNION ALL SELECT * FROM check_rollups_1d")).rows).toEqual([]);
    const { rows } = await pool.query("SELECT left(name, 3) AS name FROM schema_migrations WHERE name >= '008' ORDER BY applied_at, name");
    expect(rows.map(({ name }) => name)).toEqual(["008", "010", "011", "009"]);
  });

  it("allows one active investigation per incident, and any number of finished ones", async () => {
    const add = (status: string) => pool.query("INSERT INTO investigations (incident_id, trigger, status) SELECT id, 'auto', $1 FROM incidents LIMIT 1", [status]);
    await add("queued");
    await expect(add("running")).rejects.toThrow("uq_investigations_active");
    await pool.query("UPDATE investigations SET status = 'fallback'");
    await add("completed");
    await add("running");
  });

  it("removes everything with the service", async () => {
    await pool.query("INSERT INTO deploys (service_id, version, deployed_at) SELECT id, '1', now() FROM services");
    await pool.query("INSERT INTO service_dependencies SELECT a.id, b.id FROM services a, services b WHERE a.id <> b.id");
    await pool.query("DELETE FROM services");
    for (const table of ["deploys", "service_dependencies", "investigations"]) expect([table, (await pool.query(`SELECT 1 FROM ${table}`)).rowCount]).toEqual([table, 0]);
  });
});
