import { Pool } from "pg";
import * as platform from "@sentinel/platform";
import { pool as defaultPool } from "../config/db";

export type { Queryable } from "@sentinel/platform";

/** Commits when `work` succeeds and rolls back when it throws. Never call out over HTTP inside it. */
export function withTransaction<T>(work: (db: platform.Queryable) => Promise<T>, pool: Pool = defaultPool): Promise<T> {
  return platform.withTransaction(pool, work);
}
