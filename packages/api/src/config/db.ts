import { Pool } from "pg";
import { requireDatabaseUrl } from "./databaseUrl";
import { logger } from "./logger";

const CONNECT_TIMEOUT_MS = 5000;

export const pool = new Pool({
  connectionString: requireDatabaseUrl(),
  // Without a limit, requests hang for as long as an unreachable host takes to answer.
  connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
});

// An idle connection that drops emits "error" on the pool. Without a listener that ends the process.
// The pool replaces the connection by itself on the next query.
pool.on("error", (error) => {
  logger.warn({ err: { message: error.message, code: (error as { code?: string }).code } }, "Lost a Postgres connection");
});

const NETWORK_CODES = new Set([
  "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EPIPE", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH",
]);

/** Shutting down, starting up, out of connections, or a connection exception (class 08). */
const POSTGRES_UNAVAILABLE = /^(57P0[1-3]|53300|08...)$/;

// pg reports these without a code.
const UNAVAILABLE_MESSAGE =
  /^(Connection terminated|timeout exceeded when trying to connect|Client has encountered a connection error)/;

export function isDatabaseUnavailable(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  const { code } = error as { code?: unknown };
  if (typeof code === "string") {
    return NETWORK_CODES.has(code) || POSTGRES_UNAVAILABLE.test(code);
  }
  return UNAVAILABLE_MESSAGE.test(error.message);
}
