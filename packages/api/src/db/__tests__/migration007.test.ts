import { Pool } from "pg";
import { runMigrations } from "../migrate";
import { applyWithoutHistory, createTestDatabase, migrationFiles } from "./testDatabase";

/** A database from before Phase 0 that holds the bad data migration 007 has to repair. */
describe("Migration 007 on an existing database", () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let pool: Pool;
  const rules: Record<"duplicated" | "single" | "recovered", string> = {
    duplicated: "",
    single: "",
    recovered: "",
  };

  beforeAll(async () => {
    database = await createTestDatabase();
    pool = database.pool;
    await applyWithoutHistory(pool, migrationFiles().filter((file) => file < "007"));

    await pool.query(`
      INSERT INTO services (name, url, check_interval_seconds, timeout_ms, updated_at) VALUES
        ('normal',   'http://localhost/1', 30,      5000,    '2026-01-01'),
        ('fast',     'http://localhost/2', 2,       1000,    '2026-01-01'),
        ('overflow', 'http://localhost/3', 2147484, 5000,    '2026-01-01'),
        ('extreme',  'http://localhost/4', 0,       9999999, '2026-01-01'),
        ('hasty',    'http://localhost/5', 30,      1,       '2026-01-01');
      INSERT INTO users (email, password_hash) VALUES ('first@example.com', 'x'), ('second@example.com', 'x');
    `);
    for (const name of Object.keys(rules) as Array<keyof typeof rules>) {
      const { rows } = await pool.query(
        `INSERT INTO alert_rules (service_id, type) SELECT id, 'consecutive_failures' FROM services
         WHERE name = 'normal' RETURNING id`
      );
      rules[name] = rows[0].id;
    }
    const incident = `INSERT INTO incidents (service_id, rule_id, opened_at, resolved_at, summary)
                      SELECT id, $1, $2, $3, $4 FROM services WHERE name = 'normal'`;
    await pool.query(incident, [rules.duplicated, "2026-02-03", null, "third"]);
    await pool.query(incident, [rules.duplicated, "2026-02-01", null, "first"]);
    await pool.query(incident, [rules.duplicated, "2026-02-02", null, "second"]);
    await pool.query(incident, [rules.single, "2026-02-01", null, "only"]);
    await pool.query(incident, [rules.recovered, "2026-02-01", "2026-02-02", "old"]);
    await pool.query(incident, [rules.recovered, "2026-02-03", "2026-02-04", "older"]);

    await runMigrations(pool);
  });

  afterAll(() => database.drop());

  it("keeps the oldest open incident of each rule and closes the others", async () => {
    const { rows } = await pool.query("SELECT summary FROM incidents WHERE resolved_at IS NULL ORDER BY summary");
    expect(rows.map((row) => row.summary)).toEqual(["first", "only"]);
    expect((await pool.query("SELECT 1 FROM incidents")).rowCount).toBe(6);
  });

  it("does not touch incidents that were already resolved", async () => {
    const { rows } = await pool.query(
      "SELECT count(*)::int AS n FROM incidents WHERE rule_id = $1 AND resolved_at < '2026-02-05'",
      [rules.recovered]
    );
    expect(rows[0].n).toBe(2);
  });

  it("refuses a second open incident for a rule", async () => {
    await expect(
      pool.query(
        "INSERT INTO incidents (service_id, rule_id, summary) SELECT service_id, id, 'x' FROM alert_rules WHERE id = $1",
        [rules.single]
      )
    ).rejects.toThrow(/uq_incidents_one_open_per_rule/);
  });

  it("E15: clamps intervals and timeouts, and leaves valid services alone", async () => {
    const { rows } = await pool.query(
      `SELECT name, check_interval_seconds AS interval, timeout_ms AS timeout, updated_at > '2026-01-02' AS changed
       FROM services ORDER BY name`
    );
    expect(rows).toEqual([
      { name: "extreme", interval: 1, timeout: 60000, changed: true },
      { name: "fast", interval: 2, timeout: 1000, changed: false },
      { name: "hasty", interval: 30, timeout: 100, changed: true },
      { name: "normal", interval: 30, timeout: 5000, changed: false },
      { name: "overflow", interval: 86400, timeout: 5000, changed: true },
    ]);
  });

  it("refuses new out-of-range values", async () => {
    await expect(pool.query("UPDATE services SET check_interval_seconds = 86401")).rejects.toThrow(
      /services_interval_range/
    );
    await expect(pool.query("UPDATE services SET timeout_ms = 99")).rejects.toThrow(/services_timeout_range/);
  });

  it("makes existing users admins and later ones viewers", async () => {
    await pool.query("INSERT INTO users (email, password_hash) VALUES ('later@example.com', 'x')");
    const { rows } = await pool.query("SELECT email, role FROM users ORDER BY email");
    expect(rows).toEqual([
      { email: "first@example.com", role: "admin" },
      { email: "later@example.com", role: "viewer" },
      { email: "second@example.com", role: "admin" },
    ]);
  });
});
