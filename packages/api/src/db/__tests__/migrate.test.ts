import fs from "fs";
import os from "os";
import path from "path";
import { Pool } from "pg";
import { assertMigrated, runMigrations } from "../migrate";
import { applyWithoutHistory, createTestDatabase, migrationFiles, MIGRATIONS_DIR } from "./testDatabase";

type TestDatabase = Awaited<ReturnType<typeof createTestDatabase>>;

const LEGACY_FILES = migrationFiles().filter((file) => file < "007");

let database: TestDatabase;
let pool: Pool;
let dir: string;

beforeEach(async () => {
  database = await createTestDatabase();
  pool = database.pool;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentinel-migrations-"));
});

afterEach(async () => {
  await database.drop();
  fs.rmSync(dir, { recursive: true });
});

function write(name: string, sql: string): void {
  fs.writeFileSync(path.join(dir, name), sql);
}

async function history(): Promise<Array<{ name: string; checksum: string; applied_at: Date }>> {
  const { rows } = await pool.query("SELECT name, checksum, applied_at FROM schema_migrations ORDER BY name");
  return rows;
}

const appliedNames = async () => (await history()).map((row) => row.name);

async function tableExists(name: string): Promise<boolean> {
  const { rows } = await pool.query("SELECT to_regclass($1) IS NOT NULL AS found", [name]);
  return rows[0].found;
}

/** Changes whenever migration 002 rebuilds the unique index on checks. */
async function checksIndexId(): Promise<number> {
  const { rows } = await pool.query("SELECT 'unique_service_checked_at'::regclass::oid AS id");
  return rows[0].id;
}

describe("Migration runner", () => {
  it("installs an empty database and records every file", async () => {
    await runMigrations(pool);

    expect(await appliedNames()).toEqual(migrationFiles());
    for (const table of ["services", "checks", "error_events", "alert_rules", "incidents", "users"]) {
      expect(await tableExists(table)).toBe(true);
    }
  });

  it("changes nothing on a second start", async () => {
    await runMigrations(pool);
    const before = { history: await history(), index: await checksIndexId() };

    await runMigrations(pool);

    expect({ history: await history(), index: await checksIndexId() }).toEqual(before);
  });

  it("adopts a database created by the old runner without running its files again", async () => {
    await applyWithoutHistory(pool, LEGACY_FILES);
    const index = await checksIndexId();

    await runMigrations(pool);

    expect(await appliedNames()).toEqual(migrationFiles());
    expect(await checksIndexId()).toBe(index);
  });

  it("assertMigrated names what is missing and changes nothing", async () => {
    const all = migrationFiles();
    await expect(assertMigrated(pool)).rejects.toThrow(all.join(", "));
    expect((await pool.query("SELECT to_regclass('schema_migrations') AS name")).rows[0].name).toBeNull();
    await runMigrations(pool);
    await assertMigrated(pool);
    await pool.query("DELETE FROM schema_migrations WHERE name = $1", [all.at(-1)]);
    await expect(assertMigrated(pool)).rejects.toThrow(`is missing ${all.at(-1)}.`);
  });

  it("finishes a partly migrated database", async () => {
    await applyWithoutHistory(pool, LEGACY_FILES.slice(0, 3));
    // 005 creates two tables. With only one present it can't count as applied.
    await pool.query("CREATE TABLE alert_rules (id UUID PRIMARY KEY, service_id UUID)");
    const index = await checksIndexId();

    await runMigrations(pool, MIGRATIONS_DIR);

    expect(await appliedNames()).toEqual(migrationFiles());
    expect(await checksIndexId()).toBe(index);
    expect(await tableExists("incidents")).toBe(true);
    expect(await tableExists("users")).toBe(true);
  });

  it("adds the unique constraint when only the checks table exists", async () => {
    await applyWithoutHistory(pool, LEGACY_FILES.slice(0, 2));
    await pool.query("ALTER TABLE checks DROP CONSTRAINT unique_service_checked_at");

    await runMigrations(pool);

    expect(await checksIndexId()).toBeGreaterThan(0);
  });

  it("runs each file once when several runners start together", async () => {
    write("001_once.sql", "CREATE TABLE once (id INT); SELECT pg_sleep(0.3);");
    write("002_row.sql", "INSERT INTO once VALUES (1);");

    await Promise.all([1, 2, 3].map(() => runMigrations(database.connect(), dir)));

    expect(await appliedNames()).toEqual(["001_once.sql", "002_row.sql"]);
    expect((await pool.query("SELECT * FROM once")).rowCount).toBe(1);
  });

  it("refuses a changed file before applying anything", async () => {
    write("001_a.sql", "CREATE TABLE a (id INT);");
    await runMigrations(pool, dir);
    write("001_a.sql", "CREATE TABLE a (id BIGINT);");
    write("002_b.sql", "CREATE TABLE b (id INT);");

    await expect(runMigrations(pool, dir)).rejects.toThrow(/001_a\.sql.*changed/);

    expect(await tableExists("b")).toBe(false);
  });

  it("ignores line-ending differences between platforms", async () => {
    write("001_a.sql", "CREATE TABLE a (\n  id INT\n);\n");
    await runMigrations(pool, dir);
    write("001_a.sql", "CREATE TABLE a (\r\n  id INT\r\n);\r\n");

    await expect(runMigrations(pool, dir)).resolves.toBeUndefined();
  });

  it("rolls back a failing file and continues from it next time", async () => {
    write("001_a.sql", "CREATE TABLE a (id INT);");
    write("002_b.sql", "CREATE TABLE b (id INT); SELECT 1 / 0;");

    await expect(runMigrations(pool, dir)).rejects.toThrow(/002_b\.sql.*division by zero/);
    expect(await appliedNames()).toEqual(["001_a.sql"]);
    expect(await tableExists("b")).toBe(false);

    write("002_b.sql", "CREATE TABLE b (id INT);");
    await runMigrations(pool, dir);
    expect(await appliedNames()).toEqual(["001_a.sql", "002_b.sql"]);
  });

  it("runs a marked file outside a transaction", async () => {
    write("001_a.sql", "CREATE TABLE a (id INT);");
    write("002_index.sql", "-- sentinel:no-transaction\nCREATE INDEX CONCURRENTLY IF NOT EXISTS idx_a ON a (id);");

    await runMigrations(pool, dir);

    expect(await tableExists("idx_a")).toBe(true);
    expect(await appliedNames()).toEqual(["001_a.sql", "002_index.sql"]);
  });

  it("rebuilds an index that an interrupted concurrent build left invalid", async () => {
    write("001_a.sql", "CREATE TABLE a (id INT); INSERT INTO a VALUES (1), (1);");
    write(
      "002_index.sql",
      "-- sentinel:no-transaction\nCREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS idx_a ON a (id);"
    );
    // The duplicate makes the build fail, which leaves an invalid index behind like a crash does.
    await expect(runMigrations(pool, dir)).rejects.toThrow(/002_index\.sql/);
    expect(await tableExists("idx_a")).toBe(true);

    await pool.query("DELETE FROM a");
    await runMigrations(pool, dir);

    const { rows } = await pool.query("SELECT indisvalid FROM pg_index WHERE indexrelid = 'idx_a'::regclass");
    expect(rows[0].indisvalid).toBe(true);
  });

  it("rejects when the connection is lost while waiting for the lock", async () => {
    write("001_slow.sql", "SELECT pg_sleep(1.5);");
    const slow = runMigrations(pool, dir);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const waiting = expect(runMigrations(database.connect(), dir)).rejects.toThrow(/connection/i);
    await new Promise((resolve) => setTimeout(resolve, 300));

    const killed = await database.connect().query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
       WHERE datname = current_database() AND query LIKE '%pg_try_advisory_lock%' AND state = 'idle'
         AND pid <> pg_backend_pid()`
    );
    expect(killed.rowCount).toBe(1);

    await waiting;
    await slow;
  });

  it("polls for the lock instead of queueing, then gives up", async () => {
    write("001_a.sql", "CREATE TABLE a (id INT);");
    write("002_slow.sql", "SELECT pg_sleep(1.5);");
    const slow = runMigrations(pool, dir);
    await new Promise((resolve) => setTimeout(resolve, 300));

    const second = runMigrations(database.connect(), dir, { lockWaitMs: 500 });
    const outcome = expect(second).rejects.toThrow(/another migration/i);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const { rows } = await database
      .connect()
      .query("SELECT count(*)::int AS waiting FROM pg_locks WHERE locktype = 'advisory' AND NOT granted");
    expect(rows[0].waiting).toBe(0);

    await outcome;
    await slow;
  });

  it("fails instead of blocking traffic when a table stays locked", async () => {
    write("001_a.sql", "CREATE TABLE a (id INT);");
    await runMigrations(pool, dir);
    write("002_alter.sql", "ALTER TABLE a ADD COLUMN b INT;");
    const blocker = await pool.connect();
    try {
      await blocker.query("BEGIN; LOCK TABLE a IN ACCESS SHARE MODE;");
      await expect(runMigrations(pool, dir)).rejects.toThrow(/lock timeout/);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
    }
  }, 15_000);
});
