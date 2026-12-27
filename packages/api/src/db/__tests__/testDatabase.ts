import fs from "fs";
import path from "path";
import { Pool } from "pg";

export const MIGRATIONS_DIR = path.resolve(__dirname, "../migrations");

let counter = 0;

/**
 * Creates an empty database next to the package's own test database, whose server
 * test-support/globalSetup.js has already checked.
 */
export async function createTestDatabase(): Promise<{ pool: Pool; connect: () => Pool; drop: () => Promise<void> }> {
  const url = new URL(process.env.DATABASE_URL as string);
  const admin = new Pool({ connectionString: url.toString(), max: 1 });
  const name = `${url.pathname.slice(1)}_scratch_${process.pid}_${counter++}`;
  await admin.query(`CREATE DATABASE ${name}`);
  url.pathname = `/${name}`;

  const pools: Pool[] = [];
  const connect = () => {
    const pool = new Pool({ connectionString: url.toString() });
    pools.push(pool);
    return pool;
  };
  return {
    pool: connect(),
    connect,
    drop: async () => {
      await Promise.all(pools.map((pool) => pool.end()));
      await admin.query(`DROP DATABASE ${name}`);
      await admin.end();
    },
  };
}

export function migrationFiles(): string[] {
  return fs.readdirSync(MIGRATIONS_DIR).filter((file) => file.endsWith(".sql")).sort();
}

/** Applies files the way the runner before Phase 0 did: no history, no transaction per file. */
export async function applyWithoutHistory(pool: Pool, files: string[]): Promise<void> {
  for (const file of files) {
    await pool.query(fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8"));
  }
}
