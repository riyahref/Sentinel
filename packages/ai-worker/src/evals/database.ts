import path from "path";
import { Pool } from "pg";
import { loadRecording, insertRecording } from "./scenarios";

const ROOT = path.resolve(__dirname, "../../../..");
const DATABASE = "sentinel_test_eval";

/** A database on the disposable test server that holds only this one run. The same guard as for the tests. */
export async function createEvalDatabase(): Promise<{ pool: Pool; url: string; drop(): Promise<void> }> {
  /* eslint-disable @typescript-eslint/no-var-requires -- shared with the plain JavaScript of the tests */
  const guard = require(path.join(ROOT, "test-support/guard"));
  const { DEFAULT_DATABASE_URL } = require(path.join(ROOT, "test-support/defaults"));
  /* eslint-enable @typescript-eslint/no-var-requires */
  const url: URL = guard.assertTestDatabaseUrl(process.env.TEST_DATABASE_URL || DEFAULT_DATABASE_URL);
  url.pathname = "/postgres";
  const admin = new Pool({ connectionString: url.toString(), max: 1 });
  const { rows } = await admin.query("SELECT current_setting('sentinel.disposable', true) AS marker, current_setting('server_version_num') AS version");
  guard.assertPostgresServer({ marker: rows[0].marker, versionNum: rows[0].version });
  const name = `${DATABASE}_${process.pid}`;
  await admin.query(`CREATE DATABASE ${name}`);
  url.pathname = `/${name}`;
  process.env.DATABASE_URL = url.toString();
  const { runMigrations } = require(path.join(ROOT, "packages/api/dist/db/migrate"));
  const pool = new Pool({ connectionString: url.toString(), max: 4 });
  await runMigrations(pool, path.join(ROOT, "packages/api/src/db/migrations"));
  return {
    pool,
    url: url.toString(),
    drop: async () => {
      await pool.end();
      await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
      await admin.end();
    },
  };
}

/** Right before it is used, so that its incident opened a minute ago. */
export const addScenario = (pool: Pool, id: string) => insertRecording(pool, loadRecording(id));
