import type { Pool } from "pg";
import { AiLimits, Queryable, reserveRequest, settleRequest, usedByRun, withTransaction } from "@sentinel/platform";
import { TokenUsage } from "../model/provider";
import { Limiter } from "./investigate";

/** Counts in Postgres. `onSettled` runs in the same transaction. */
export const databaseLimiter = (
  pool: Pool, runId: string, limits: AiLimits, onSettled: (db: Queryable, usage: TokenUsage | null, counted: number) => Promise<void> = async () => {}
): Limiter => ({
  used: () => usedByRun(pool, runId),
  reserve: (tokens) => reserveRequest(pool, runId, tokens, limits),
  settle: (id, usage, counted, blockMs) =>
    withTransaction(pool, async (db) => {
      await settleRequest(db, id, counted, blockMs);
      await onSettled(db, usage, counted);
    }),
});
