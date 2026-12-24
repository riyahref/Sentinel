import { Pool, PoolClient, PoolConfig } from "pg";
import type { Logger } from "pino";

const CONNECT_TIMEOUT_MS = 5000;

/** Anything a query can run on: the pool, or the client of an open transaction. */
export type Queryable = Pick<PoolClient, "query">;

export function createDatabasePool(connectionString: string, logger: Logger, options: PoolConfig = {}): Pool {
  const pool = new Pool({
    connectionString,
    // Without a limit, work hangs for as long as an unreachable host takes to answer.
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    keepAlive: true,
    ...options,
  });
  // An idle connection that drops emits "error" on the pool. Without a listener that ends the process.
  // The pool replaces the connection by itself on the next query.
  pool.on("error", (error) => {
    logger.warn({ err: { message: error.message, code: (error as { code?: string }).code } }, "Lost a Postgres connection");
  });
  return pool;
}

const NETWORK_CODES = new Set([
  "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EPIPE", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH",
]);

/** Shutting down, starting up, out of connections, or a connection exception (class 08). */
const POSTGRES_UNAVAILABLE = /^(57P0[1-3]|53300|08...)$/;

// pg reports these without a code.
const UNAVAILABLE_MESSAGE =
  /^(Connection terminated|timeout exceeded when trying to connect|Client has encountered a connection error|Query read timeout)/;

const codeOf = (error: Error): string | undefined => {
  const { code } = error as { code?: unknown };
  return typeof code === "string" ? code : undefined;
};

export function isDatabaseUnavailable(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  const code = codeOf(error);
  return code ? NETWORK_CODES.has(code) || POSTGRES_UNAVAILABLE.test(code) : UNAVAILABLE_MESSAGE.test(error.message);
}

/** Serialization failure, deadlock, lock timeout, or a statement that ran too long. */
const WORTH_REPEATING = new Set(["40001", "40P01", "55P03", "57014"]);

/** The same work can succeed later, because the cause wasn't the work itself. */
export function isTransientDatabaseError(error: unknown): boolean {
  return isDatabaseUnavailable(error) || (error instanceof Error && WORTH_REPEATING.has(codeOf(error) ?? ""));
}

/** Commits when `work` succeeds and rolls back when it throws. Never call out over HTTP inside it. */
export async function withTransaction<T>(pool: Pool, work: (db: Queryable) => Promise<T>): Promise<T> {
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
