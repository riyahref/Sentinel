import {
  CHECK_RETENTION_DAYS, Queryable, ROLLUP_WIDTH_SQL, SUM_OF_HISTOGRAMS_SQL, latencySlot, rollupOfChecksSql, singleLatency, startOfDaySql, timeSlotSql,
} from "@sentinel/platform";
import { CheckResultInput } from "@sentinel/shared";

const TODAY = startOfDaySql("now()");
/** Raw checks of an older day may already be partly deleted, so its rollups can't be calculated again. */
const FIRST_COMPLETE = `now() - ${CHECK_RETENTION_DAYS} * interval '24 hours' + interval '1 hour'`;

/**
 * Adds a check that was just stored, in the same transaction. The day only has a row once it was verified, so
 * the second part changes something for late checks only. The caller holds the lock of the service.
 */
export async function addToRollups(db: Queryable, check: CheckResultInput, intervalSeconds: number): Promise<void> {
  const add = (table: string) => `
    total = ${table}.total + 1, ok = ${table}.ok + $3, covered_seconds = ${table}.covered_seconds + $4,
    latency_hist[$5] = ${table}.latency_hist[$5] + 1, latency_max_ms = greatest(${table}.latency_max_ms, $6)`;
  await db.query(
    `WITH added AS (
       INSERT INTO check_rollups_5m AS r (service_id, bucket, total, ok, covered_seconds, latency_hist, latency_max_ms)
       VALUES ($1, ${timeSlotSql(ROLLUP_WIDTH_SQL, "$2::timestamptz")}, 1, $3::int, $4::int, $7::int[], $6::int)
       ON CONFLICT (service_id, bucket) DO UPDATE SET ${add("r")}
     )
     UPDATE check_rollups_1d d SET ${add("d")} WHERE service_id = $1 AND bucket = ${startOfDaySql("$2::timestamptz")}`,
    [check.serviceId, check.checkedAt, check.success ? 1 : 0, intervalSeconds, latencySlot(check.latencyMs), check.latencyMs, singleLatency(check.latencyMs)]
  );
}

export interface ServiceDay {
  serviceId: string;
  day: Date;
}

/**
 * Finished days without a verified daily row, and the last `recheck` days. Days from before the service existed
 * get a row too, so that readers find every day of their window. The day before a missing one counts
 * too: a worker of an older version, which writes no rollups, may have stored its last checks. Oldest first, so
 * that an interrupted run finds that day again.
 */
export async function listDaysToFinish(db: Queryable, recheck: number): Promise<ServiceDay[]> {
  const { rows } = await db.query<{ service_id: string; day: Date }>(
    `SELECT s.id AS service_id, day FROM services s
     CROSS JOIN generate_series(${startOfDaySql(FIRST_COMPLETE)} + interval '24 hours', ${TODAY} - interval '24 hours', interval '24 hours') day
     WHERE day >= ${TODAY} - $1 * interval '24 hours'
       OR NOT EXISTS (SELECT 1 FROM check_rollups_1d WHERE service_id = s.id AND bucket = day)
       OR (day + interval '24 hours' < ${TODAY}
           AND NOT EXISTS (SELECT 1 FROM check_rollups_1d WHERE service_id = s.id AND bucket = day + interval '24 hours'))
     ORDER BY day, s.id`,
    [recheck]
  );
  return rows.map((row) => ({ serviceId: row.service_id, day: row.day }));
}

/** Every day that still has all its raw checks, today included. */
export async function listDaysWithChecks(db: Queryable): Promise<ServiceDay[]> {
  const { rows } = await db.query<{ service_id: string; day: Date }>(
    `SELECT s.id AS service_id, day FROM services s
     CROSS JOIN generate_series(${startOfDaySql(FIRST_COMPLETE)} + interval '24 hours', ${TODAY}, interval '24 hours') day
     ORDER BY day, s.id`
  );
  return rows.map((row) => ({ serviceId: row.service_id, day: row.day }));
}

const CHANGED = "(r.total, r.ok, r.latency_hist, r.latency_max_ms) IS DISTINCT FROM (excluded.total, excluded.ok, excluded.latency_hist, excluded.latency_max_ms)";
const REPLACE = `total = excluded.total, ok = excluded.ok, covered_seconds = excluded.covered_seconds,
  latency_hist = excluded.latency_hist, latency_max_ms = excluded.latency_max_ms`;

/**
 * Makes the 5-minute rows of a day equal to its raw checks. Replaces instead of adding, so repeating it is safe.
 * A row that is already right stays, because it knows which interval was in force. The caller holds the lock.
 * Returns how many rows were wrong.
 */
export async function replaceRollups(db: Queryable, { serviceId, day }: ServiceDay): Promise<number> {
  const { rows } = await db.query<{ changed: number }>(
    `WITH raw AS MATERIALIZED (
       ${rollupOfChecksSql("service_id = $1 AND checked_at >= $2 AND checked_at < $2::timestamptz + interval '24 hours'",
         "(SELECT check_interval_seconds FROM services WHERE id = $1)")}
     ), removed AS (
       DELETE FROM check_rollups_5m WHERE service_id = $1 AND bucket >= $2 AND bucket < $2::timestamptz + interval '24 hours'
         AND NOT EXISTS (SELECT 1 FROM raw WHERE raw.bucket = check_rollups_5m.bucket) RETURNING 1
     ), replaced AS (
       INSERT INTO check_rollups_5m AS r (service_id, bucket, total, ok, covered_seconds, latency_hist, latency_max_ms)
       SELECT $1, bucket, total, ok, covered_seconds, latency_hist, latency_max_ms FROM raw
       ON CONFLICT (service_id, bucket) DO UPDATE SET ${REPLACE} WHERE ${CHANGED} RETURNING 1
     )
     SELECT ((SELECT count(*) FROM removed) + (SELECT count(*) FROM replaced))::int AS changed`,
    [serviceId, day]
  );
  return rows[0].changed;
}

/** Writes the daily row from 5-minute rows that were just verified. Its existence tells readers to trust both. Never for today. */
export async function writeDay(db: Queryable, { serviceId, day }: ServiceDay): Promise<void> {
  await db.query(
    `INSERT INTO check_rollups_1d AS r (service_id, bucket, total, ok, covered_seconds, latency_hist, latency_max_ms)
     SELECT $1, $2, coalesce(sum(total), 0), coalesce(sum(ok), 0), coalesce(sum(covered_seconds), 0),
            CASE WHEN count(*) = 0 THEN array_fill(0, ARRAY[18]) ELSE ${SUM_OF_HISTOGRAMS_SQL} END, coalesce(max(latency_max_ms), 0)
     FROM check_rollups_5m
     WHERE service_id = $1 AND bucket >= $2 AND bucket < $2::timestamptz + interval '24 hours'
     HAVING $2 < ${TODAY}
     ON CONFLICT (service_id, bucket) DO UPDATE SET ${REPLACE} WHERE ${CHANGED} OR r.covered_seconds <> excluded.covered_seconds`,
    [serviceId, day]
  );
}

/** False once raw checks of this day may have been deleted. */
export async function isComplete(db: Queryable, day: Date): Promise<boolean> {
  return (await db.query<{ complete: boolean }>(`SELECT $1::timestamptz >= ${FIRST_COMPLETE} AS complete`, [day])).rows[0].complete;
}
