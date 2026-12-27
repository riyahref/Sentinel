import crypto from "crypto";
import fs from "fs";
import path from "path";
import { Pool, PoolClient } from "pg";
import { logger } from "../config/logger";

/** Any fixed number works, as long as every Sentinel version uses the same one. */
const LOCK_KEY = 727_003_001;
const LOCK_POLL_MS = 250;
const DEFAULT_LOCK_WAIT_MS = 60_000;

/**
 * First line of a file that can't run inside a transaction, such as CREATE INDEX CONCURRENTLY.
 * Such a file must hold one statement that is safe to repeat, because a crash after it ran but
 * before it was recorded makes it run again.
 */
const NO_TRANSACTION_MARKER = "-- sentinel:no-transaction";

/**
 * Databases created before this runner have no history. Each query tells whether a file's result is
 * already there. A file whose result is only partly there is run again, which files 001-006 allow.
 */
const LEGACY_PROBES: Record<string, string> = {
  "001_create_services.sql": "to_regclass('services') IS NOT NULL",
  "002_create_checks.sql": `EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = to_regclass('checks') AND conname = 'unique_service_checked_at'
  ) AND to_regclass('idx_checks_service_id_checked_at') IS NOT NULL`,
  "003_add_api_key_to_services.sql": `EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = to_regclass('services') AND attname = 'api_key_hash' AND NOT attisdropped
  )`,
  "004_create_error_events.sql": "to_regclass('error_events') IS NOT NULL",
  "005_create_alert_rules_and_incidents.sql":
    "to_regclass('alert_rules') IS NOT NULL AND to_regclass('incidents') IS NOT NULL",
  "006_create_users.sql": "to_regclass('users') IS NOT NULL",
};

interface Migration {
  name: string;
  sql: string;
  checksum: string;
}

export interface MigrationOptions {
  /** How long to wait for another runner to finish. */
  lockWaitMs?: number;
}

function findMigrationsDirectory(): string {
  const candidatePaths = [
    path.resolve(__dirname, "migrations"),
    path.resolve(__dirname, "../../../api/src/db/migrations"),
    path.resolve(__dirname, "../../api/src/db/migrations"),
    path.resolve(process.cwd(), "packages/api/src/db/migrations"),
    path.resolve(process.cwd(), "src/db/migrations"),
  ];
  const found = candidatePaths.find((candidate) => fs.existsSync(candidate));
  if (!found) {
    throw new Error("Could not find database migrations directory");
  }
  return found;
}

function readMigrations(dir: string): Migration[] {
  return fs
    .readdirSync(dir)
    .filter((file) => file.endsWith(".sql"))
    .sort()
    .map((name) => {
      // Git may check the same file out with CRLF on Windows and LF elsewhere.
      const sql = fs.readFileSync(path.join(dir, name), "utf8").replace(/\r\n/g, "\n");
      return { name, sql, checksum: crypto.createHash("sha256").update(sql).digest("hex") };
    });
}

/**
 * Polls rather than waiting inside Postgres: a session queued on the lock holds a snapshot, and
 * CREATE INDEX CONCURRENTLY in the other runner would wait for that snapshot, a deadlock.
 */
async function acquireLock(client: PoolClient, waitMs: number): Promise<void> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const { rows } = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock($1) AS locked", [
      LOCK_KEY,
    ]);
    if (rows[0].locked) return;
    if (Date.now() >= deadline) {
      throw new Error(`Another migration is still running after ${waitMs}ms`);
    }
    await new Promise((resolve) => setTimeout(resolve, LOCK_POLL_MS));
  }
}

async function inTransaction(client: PoolClient, work: () => Promise<void>): Promise<void> {
  await client.query("BEGIN");
  try {
    // A migration that can't get its locks must fail, not queue in front of live traffic.
    await client.query("SET LOCAL lock_timeout = '5s'");
    await work();
    await client.query("COMMIT");
  } catch (error) {
    // The original error matters more than a rollback that fails because the connection is gone.
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

async function record(client: PoolClient, migration: Migration): Promise<void> {
  await client.query("INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)", [
    migration.name,
    migration.checksum,
  ]);
}

/** Creates the history table and, on a database from the old runner, records what already exists. */
async function ensureHistory(client: PoolClient, migrations: Migration[]): Promise<void> {
  const { rows } = await client.query<{ found: boolean }>(
    "SELECT to_regclass('schema_migrations') IS NOT NULL AS found"
  );
  if (rows[0].found) return;

  await inTransaction(client, async () => {
    await client.query(`
      CREATE TABLE schema_migrations (
        name TEXT PRIMARY KEY,
        checksum TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    for (const migration of migrations) {
      const probe = LEGACY_PROBES[migration.name];
      if (!probe) continue;
      const result = await client.query<{ applied: boolean }>(`SELECT (${probe}) AS applied`);
      if (result.rows[0].applied) {
        await record(client, migration);
        logger.info({ migration: migration.name }, "Recorded migration that was already applied");
      }
    }
  });
}

/**
 * A concurrent build that fails leaves an invalid index behind. IF NOT EXISTS would then skip the
 * build, and the file would be recorded without a working index.
 */
async function dropInvalidIndexes(client: PoolClient, migration: Migration): Promise<void> {
  const { rows } = await client.query<{ name: string; identifier: string }>(
    `SELECT c.relname AS name, c.oid::regclass::text AS identifier
     FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
     WHERE NOT i.indisvalid`
  );
  const words = new Set(migration.sql.match(/\w+/g));
  for (const { name, identifier } of rows) {
    if (words.has(name)) {
      await client.query(`DROP INDEX CONCURRENTLY ${identifier}`);
      logger.warn({ migration: migration.name, index: name }, "Dropped an invalid index before rebuilding it");
    }
  }
}

async function apply(client: PoolClient, migration: Migration): Promise<void> {
  try {
    if (migration.sql.startsWith(NO_TRANSACTION_MARKER)) {
      await dropInvalidIndexes(client, migration);
      await client.query(migration.sql);
      await record(client, migration);
    } else {
      await inTransaction(client, async () => {
        await client.query(migration.sql);
        await record(client, migration);
      });
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Migration ${migration.name} failed: ${reason}`, { cause: error });
  }
  logger.info({ migration: migration.name }, "Applied migration");
}

/** For an API that doesn't migrate itself. Names what is missing instead of failing on the first query. */
export async function assertMigrated(pool: Pool, migrationsPath?: string): Promise<void> {
  const { rows: history } = await pool.query("SELECT to_regclass('schema_migrations') IS NOT NULL AS found");
  const { rows } = history[0].found ? await pool.query<{ name: string }>("SELECT name FROM schema_migrations") : { rows: [] };
  const applied = new Set(rows.map((row) => row.name));
  const missing = readMigrations(migrationsPath ?? findMigrationsDirectory()).filter(({ name }) => !applied.has(name));
  if (missing.length > 0) {
    throw new Error(
      `The database is missing ${missing.map(({ name }) => name).join(", ")}. Run node packages/api/dist/scripts/migrate.js first`
    );
  }
}

/** Applies each migration file once, in name order. Safe to call from several processes at once. */
export async function runMigrations(
  pool: Pool,
  migrationsPath?: string,
  options: MigrationOptions = {}
): Promise<void> {
  const migrations = readMigrations(migrationsPath ?? findMigrationsDirectory());
  const client = await pool.connect();
  // Without a listener, losing the connection between two queries would end the process. The next
  // query reports the loss instead.
  const ignoreConnectionError = () => {};
  client.on("error", ignoreConnectionError);
  let failure: Error | undefined;
  try {
    await acquireLock(client, options.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS);
    await ensureHistory(client, migrations);

    const { rows } = await client.query<{ name: string; checksum: string }>(
      "SELECT name, checksum FROM schema_migrations"
    );
    const applied = new Map(rows.map((row) => [row.name, row.checksum]));

    for (const { name, checksum } of migrations) {
      if (applied.has(name) && applied.get(name) !== checksum) {
        throw new Error(`Migration ${name} was changed after it was applied. Add a new file instead.`);
      }
    }
    // History may name files this version doesn't have. That is expected after a rollback.
    for (const migration of migrations) {
      if (!applied.has(migration.name)) {
        await apply(client, migration);
      }
    }
    await client.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]);
  } catch (error) {
    failure = error instanceof Error ? error : new Error(String(error));
    throw error;
  } finally {
    // After a failure the connection is closed, which also releases the lock.
    client.release(failure);
    if (!failure) client.off("error", ignoreConnectionError);
  }
}
