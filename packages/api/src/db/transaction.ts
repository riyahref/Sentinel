import { Pool, PoolClient } from "pg";
import { pool as defaultPool } from "../config/db";

/** Anything a repository can run a query on: the pool, or the client of an open transaction. */
export type Queryable = Pick<PoolClient, "query">;

/** Commits when `work` succeeds and rolls back when it throws. Never call out over HTTP inside it. */
export async function withTransaction<T>(work: (db: Queryable) => Promise<T>, pool: Pool = defaultPool): Promise<T> {
  const client = await pool.connect();
  // A checked-out client has no listener of its own, and a lost connection would end the process.
  // The running query rejects as well, so nothing is hidden.
  const ignore = () => {};
  client.on("error", ignore);
  let broken: Error | undefined;
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch((rollbackError: Error) => (broken = rollbackError));
    throw error;
  } finally {
    client.removeListener("error", ignore);
    client.release(broken);
  }
}
