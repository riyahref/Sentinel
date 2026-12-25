import { withTransaction } from "@sentinel/platform";
import { pool } from "../config/db";
import { logger } from "../config/logger";
import { lockService } from "../repositories/alertRulesRepository";
import * as rollups from "../repositories/rollupsRepository";

/** Holds the lock that storing a check needs, so no check can arrive between reading and writing. */
function finishDay(day: rollups.ServiceDay): Promise<number> {
  return withTransaction(pool, async (db) => {
    if (!(await lockService(db, day.serviceId)) || !(await rollups.isComplete(db, day.day))) return 0;
    const changed = await rollups.replaceRollups(db, day);
    await rollups.writeDay(db, day);
    return changed;
  });
}

async function finishAll(days: rollups.ServiceDay[], signal?: AbortSignal) {
  let changed = 0;
  for (const day of days) {
    if (signal?.aborted) break;
    changed += await finishDay(day);
  }
  return { days: days.length, changed };
}

/** Verifies finished days against their raw checks and writes their daily rows. This also fills gaps after a rollback. */
export async function finishDays(signal: AbortSignal, recheck = 0): Promise<void> {
  const result = await finishAll(await rollups.listDaysToFinish(pool, recheck), signal);
  if (result.changed > 0) logger.info(result, "Corrected rollups from the raw checks");
}

/** Compares everything with the raw checks, however old. Safe to stop, to repeat, and to run during traffic. */
export async function backfillRollups(): Promise<{ days: number; changed: number }> {
  return finishAll(await rollups.listDaysWithChecks(pool));
}
