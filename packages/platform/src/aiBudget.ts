import type { Pool } from "pg";
import { Queryable, withTransaction } from "./database";

/** Any number that nothing else in this database uses as an advisory lock. */
const LOCK_KEY = 7364502;
const MINUTE_MS = 60_000;
/** A request that was never settled, because its process died, counts as running for this long. */
const LONGEST_REQUEST_MS = 60_000;

export interface AiLimits {
  requestsPerMinute: number;
  tokensPerMinute: number;
  requestsPerDay: number;
  tokensPerDay: number;
}

/** Of one investigation, across a restart. */
export const RUN_LIMITS = { requests: 4, tokens: 20_000 };

const DEFAULTS: [keyof AiLimits, string, number][] = [
  ["requestsPerMinute", "AI_REQUESTS_PER_MINUTE", 10],
  ["tokensPerMinute", "AI_TOKENS_PER_MINUTE", 8000],
  ["requestsPerDay", "AI_REQUESTS_PER_DAY", 100],
  ["tokensPerDay", "AI_TOKENS_PER_DAY", 200_000],
];

/** The defaults are those of Groq's free plan. An empty setting counts as not set. */
export function readAiLimits(settings: NodeJS.ProcessEnv = process.env): AiLimits {
  return Object.fromEntries(
    DEFAULTS.map(([key, name, preset]) => {
      const value = settings[name] ? Number(settings[name]) : preset;
      if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${name} must be a whole number of at least 0`);
      return [key, value];
    })
  ) as unknown as AiLimits;
}

export const isAiEnabled = (settings: NodeJS.ProcessEnv = process.env) => settings.AI_ENABLED === "true";

export type Reservation =
  | { status: "reserved"; id: string }
  /** The limit per minute, or a Retry-After. */
  | { status: "wait"; waitMs: number }
  | { status: "refused"; limit: "day" | "run" | "too_large" };

interface Usage {
  requests: number;
  tokens: number;
}

/** A settled request counts what it used, and any other one everything it had reserved. */
const REQUESTS = "CASE WHEN settled_at IS NULL THEN reserved_requests ELSE spent_requests END";
const TOKENS = "CASE WHEN settled_at IS NULL THEN reserved_tokens ELSE spent_tokens END";

async function sumOf(db: Queryable, where: string, params: unknown[] = []): Promise<Usage> {
  const { rows } = await db.query<Usage>(
    `SELECT coalesce(sum(${REQUESTS}), 0)::int AS requests, coalesce(sum(${TOKENS}), 0)::int AS tokens FROM ai_spend WHERE ${where}`,
    params
  );
  return rows[0];
}

/** Any 24 hours, which is stricter than a calendar day in every time zone. */
const usedToday = (db: Queryable) => sumOf(db, "reserved_at > now() - interval '1 day'");

/** Of the limit that is closer. Null when nothing was used in the last 24 hours. */
export async function usedTodayPercent(db: Queryable, limits: AiLimits): Promise<number | null> {
  const used = await usedToday(db);
  if (used.requests === 0) return null;
  return 100 * Math.max(used.requests / Math.max(1, limits.requestsPerDay), used.tokens / Math.max(1, limits.tokensPerDay));
}

/** Whether a whole investigation still fits into the day. A run that has to stop halfway only wastes the rest. */
export async function hasRoomForRun(db: Queryable, limits: AiLimits): Promise<boolean> {
  const used = await usedToday(db);
  return used.requests + RUN_LIMITS.requests <= limits.requestsPerDay && used.tokens + RUN_LIMITS.tokens <= limits.tokensPerDay;
}

export const usedByRun = (db: Queryable, runId: string) => sumOf(db, "purpose = 'investigation' AND ref_id = $1", [runId]);

/** How long until enough requests of the last minute have left the window. */
async function waitForMinute(db: Queryable, limits: AiLimits, tokens: number): Promise<number> {
  const { rows } = await db.query<Usage & { leavesInMs: number }>(
    `SELECT ${REQUESTS} AS requests, ${TOKENS} AS tokens,
            ceil(extract(epoch FROM coalesce(settled_at, reserved_at + $1 * interval '1 millisecond') - now()) * 1000 + $2)::float8 AS "leavesInMs"
     FROM ai_spend WHERE coalesce(settled_at, reserved_at + $1 * interval '1 millisecond') > now() - $2 * interval '1 millisecond'
     ORDER BY "leavesInMs"`,
    [LONGEST_REQUEST_MS, MINUTE_MS]
  );
  let used = rows.reduce((sum, row) => ({ requests: sum.requests + row.requests, tokens: sum.tokens + row.tokens }), { requests: 0, tokens: 0 });
  let waitMs = 0;
  for (const row of rows) {
    if (used.requests + 1 <= limits.requestsPerMinute && used.tokens + tokens <= limits.tokensPerMinute) break;
    used = { requests: used.requests - row.requests, tokens: used.tokens - row.tokens };
    waitMs = row.leavesInMs;
  }
  return waitMs;
}

/**
 * Books one request before it is sent. All limits are checked and the row is written under one lock, so
 * neither a restart nor a second worker can exceed them.
 */
export function reserveRequest(pool: Pool, runId: string, tokens: number, limits: AiLimits): Promise<Reservation> {
  return withTransaction(pool, async (db): Promise<Reservation> => {
    await db.query("SELECT pg_advisory_xact_lock($1)", [LOCK_KEY]);
    const run = await usedByRun(db, runId);
    if (run.requests + 1 > RUN_LIMITS.requests || run.tokens + tokens > RUN_LIMITS.tokens) return { status: "refused", limit: "run" };
    if (limits.requestsPerMinute < 1 || tokens > limits.tokensPerMinute) return { status: "refused", limit: "too_large" };
    const day = await usedToday(db);
    if (day.requests + 1 > limits.requestsPerDay || day.tokens + tokens > limits.tokensPerDay) return { status: "refused", limit: "day" };
    const { rows: blocked } = await db.query<{ ms: number }>(
      "SELECT coalesce(ceil(extract(epoch FROM max(blocked_until) - now()) * 1000), 0)::float8 AS ms FROM ai_spend WHERE blocked_until > now()"
    );
    const waitMs = Math.max(blocked[0].ms, await waitForMinute(db, limits, tokens));
    if (waitMs > 0) return { status: "wait", waitMs };
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO ai_spend (day, purpose, ref_id, attempt, reserved_requests, reserved_tokens, reserved_at)
       SELECT (clock_timestamp() AT TIME ZONE 'UTC')::date, 'investigation', $1, count(*) + 1, 1, $2, clock_timestamp()
       FROM ai_spend WHERE purpose = 'investigation' AND ref_id = $1 RETURNING id`,
      [runId, tokens]
    );
    return { status: "reserved", id: rows[0].id };
  });
}

/** After the answer, or its failure. `blockMs` is the provider's Retry-After, which then holds for every worker. */
export async function settleRequest(db: Queryable, id: string, tokens: number, blockMs = 0): Promise<void> {
  await db.query(
    `UPDATE ai_spend SET spent_requests = 1, spent_tokens = $2, settled_at = now(),
                         blocked_until = CASE WHEN $3 > 0 THEN now() + $3 * interval '1 millisecond' END
     WHERE id = $1 AND settled_at IS NULL`,
    [id, tokens, blockMs]
  );
}
