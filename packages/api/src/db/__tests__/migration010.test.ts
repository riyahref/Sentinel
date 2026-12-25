import fs from "fs";
import os from "os";
import path from "path";
import { Pool } from "pg";
import { runMigrations } from "../migrate";
import { createTestDatabase, migrationFiles, MIGRATIONS_DIR } from "./testDatabase";

const folders: string[] = [];

/** A folder with some of the migrations, and more files if given. */
function migrations(wanted: (name: string) => boolean, extra: Record<string, string> = {}): string {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "sentinel-migrations-"));
  folders.push(folder);
  for (const file of migrationFiles().filter(wanted)) fs.copyFileSync(path.join(MIGRATIONS_DIR, file), path.join(folder, file));
  for (const [name, sql] of Object.entries(extra)) fs.writeFileSync(path.join(folder, name), sql);
  return folder;
}

/** A Phase 1 installation with errors, an open incident, keys, schedules and notifications. */
describe("Migration 010 on a Phase 1 database", () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let pool: Pool;
  let before: Record<string, unknown[]>;

  async function snapshot(tables: string[]): Promise<Record<string, unknown[]>> {
    const result: Record<string, unknown[]> = {};
    for (const table of tables) result[table] = (await pool.query(`SELECT * FROM ${table} t ORDER BY t::text`)).rows;
    return result;
  }

  const tableNames = async () =>
    (await pool.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'schema_migrations' ORDER BY 1")).rows.map(
      (row) => row.tablename as string
    );

  beforeAll(async () => {
    database = await createTestDatabase();
    pool = database.pool;
    await runMigrations(pool, migrations((name) => name < "009"));
    await pool.query(`
      INSERT INTO users (email, password_hash, role) VALUES ('a@example.com', 'x', 'admin');
      INSERT INTO services (name, url, check_interval_seconds) VALUES ('one', 'http://localhost/1', 30), ('two', 'http://localhost/2', 60);
      INSERT INTO service_api_keys (service_id, name, key_hash, scopes) SELECT id, 'default', 'hash-' || name, '{errors:write}' FROM services;
      INSERT INTO check_schedules (service_id) SELECT id FROM services;
      INSERT INTO checks (service_id, checked_at, latency_ms, success) SELECT id, now() - n * interval '30 seconds', 5, true FROM services, generate_series(1, 50) n;
      INSERT INTO error_events (service_id, occurred_at, route, message, stack_trace)
        SELECT id, now() - n * interval '1 hour', '/x', 'failed ' || n, 'Error: failed' FROM services, generate_series(1, 40) n;
      INSERT INTO alert_rules (service_id, type, config) SELECT id, 'consecutive_failures', '{"count": 3}' FROM services;
      INSERT INTO incidents (service_id, rule_id, summary) SELECT service_id, id, 'failing' FROM alert_rules;
      INSERT INTO incident_events (incident_id, type, actor_type) SELECT id, 'opened', 'system' FROM incidents;
      INSERT INTO notification_deliveries (incident_id, channel, event_key) SELECT id, 'slack', 'opened' FROM incidents;
    `);
    const tables = await tableNames();
    before = await snapshot(tables);
    for (const table of ["services", "checks", "error_events", "incidents", "service_api_keys"]) expect(before[table]).not.toEqual([]);
    await runMigrations(pool);
  });

  afterAll(async () => {
    await database.drop();
    for (const folder of folders) fs.rmSync(folder, { recursive: true });
  });

  it("keeps every row and value", async () => {
    const tables = Object.keys(before);
    const after = await snapshot(tables);
    for (const table of tables) {
      expect(after[table]).toHaveLength(before[table].length);
      expect(after[table]).toEqual(expect.arrayContaining(before[table].map((row) => expect.objectContaining(row as object))));
    }
  });

  it("leaves the old errors without an issue", async () => {
    expect((await pool.query("SELECT DISTINCT issue_id, release, error_type FROM error_events")).rows).toEqual([
      { issue_id: null, release: null, error_type: null },
    ]);
  });

  it("can still get a 009 later, which phase 2 needs", async () => {
    const withPhase2 = migrations(() => true, { "009_later.sql": "CREATE TABLE later (id INT);" });
    await runMigrations(pool, withPhase2);
    await runMigrations(pool, withPhase2);
    const { rows } = await pool.query("SELECT name FROM schema_migrations WHERE name >= '008' ORDER BY applied_at, name");
    expect(rows.map((row) => row.name.slice(0, 3))).toEqual(["008", "010", "011", "009"]);
    expect(await tableNames()).toContain("later");
  });

  it("keeps an error when its issue goes, and removes everything with the service", async () => {
    await pool.query(`
      WITH i AS (INSERT INTO issues (service_id, title, first_seen_at, last_seen_at) SELECT id, 'failed', now(), now() FROM services RETURNING id, service_id),
           f AS (INSERT INTO issue_fingerprints (service_id, algo_version, fingerprint, issue_id) SELECT service_id, 1, 'abc', id FROM i)
      UPDATE error_events e SET issue_id = i.id FROM i WHERE i.service_id = e.service_id`);
    await pool.query("DELETE FROM issues WHERE service_id = (SELECT id FROM services WHERE name = 'one')");
    expect((await pool.query("SELECT count(*)::int AS all, count(issue_id)::int AS grouped FROM error_events")).rows[0]).toEqual({ all: 80, grouped: 40 });
    await pool.query("DELETE FROM services");
    for (const table of ["issues", "issue_fingerprints", "error_events"]) {
      expect([table, (await pool.query(`SELECT 1 FROM ${table}`)).rowCount]).toEqual([table, 0]);
    }
  });
});
