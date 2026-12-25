import { ROLLUP_WIDTH_SQL, SUM_OF_HISTOGRAMS_SQL, rollupOfChecksSql, startOfDaySql, timeSlotSql } from "@sentinel/platform";
import { pool } from "../config/db";

export interface MetricsPoint {
  t: Date;
  total: number;
  ok: number;
}

/** With exact percentiles: p50, p95 and p99. */
export interface RawPoint extends MetricsPoint {
  percentiles: [number, number, number];
}

export interface RollupPoint extends MetricsPoint {
  covered_seconds: number;
  latency_hist: number[];
  latency_max_ms: number;
}

const TODAY = startOfDaySql("now()");
const isVerified = (time: string) =>
  `EXISTS (SELECT 1 FROM check_rollups_1d d WHERE d.service_id = $1 AND d.bucket = ${startOfDaySql(time)} AND d.bucket < ${TODAY})`;

/** The last 24 hours from raw checks: the points, and one row for all checks together, whose time is null. */
export async function getDay(serviceId: string, stepSeconds: number): Promise<{ all: RawPoint; points: RawPoint[] }> {
  const { rows } = await pool.query<Omit<RawPoint, "t"> & { t: Date | null }>(
    `SELECT t, count(*)::int AS total, (count(*) FILTER (WHERE success))::int AS ok,
            percentile_disc(ARRAY[0.5, 0.95, 0.99]) WITHIN GROUP (ORDER BY latency_ms) AS percentiles
     FROM (SELECT ${timeSlotSql("$2 * interval '1 second'", "checked_at")} AS t, success, latency_ms
           FROM checks WHERE service_id = $1 AND checked_at >= now() - interval '24 hours') c
     GROUP BY GROUPING SETS ((t), ()) ORDER BY t NULLS FIRST`,
    [serviceId, stepSeconds]
  );
  const [all, ...points] = rows as RawPoint[];
  return { all, points };
}

/**
 * The checks of the last days, added up per step. A day counts from its rollups only when its daily row says
 * that they were verified. Everything else comes from the raw checks: today, the 5 minutes in which the window
 * begins, and days that no rollup exists for. So the numbers of checks are exact in every case.
 */
export async function getDays(serviceId: string, days: number, stepSeconds: number): Promise<RollupPoint[]> {
  const start = "now() - $2 * interval '24 hours'";
  const firstRollup = timeSlotSql(ROLLUP_WIDTH_SQL, `${start} + ${ROLLUP_WIDTH_SQL} - interval '1 microsecond'`);
  const { rows } = await pool.query<RollupPoint>(
    `WITH raw_ranges AS (
       SELECT greatest(day, ${start}) AS since,
              CASE WHEN ${isVerified("day")} THEN ${firstRollup} ELSE day + interval '24 hours' END AS until
       FROM generate_series(${startOfDaySql(start)}, ${TODAY}, interval '24 hours') day
     ), parts AS (
       SELECT bucket, total, ok, covered_seconds, latency_hist, latency_max_ms FROM check_rollups_5m
       WHERE service_id = $1 AND bucket >= ${firstRollup} AND bucket < ${TODAY}
         AND ${startOfDaySql("bucket")} IN (SELECT bucket FROM check_rollups_1d WHERE service_id = $1 AND bucket >= ${startOfDaySql(start)})
       UNION ALL
       SELECT raw.* FROM raw_ranges, LATERAL (${rollupOfChecksSql("service_id = $1 AND checked_at >= since AND checked_at < until", "(SELECT check_interval_seconds FROM services WHERE id = $1)")}) raw
       WHERE since < until
     )
     SELECT ${timeSlotSql("$3 * interval '1 second'", "bucket")} AS t, sum(total)::int AS total, sum(ok)::int AS ok, sum(covered_seconds)::int AS covered_seconds,
            ${SUM_OF_HISTOGRAMS_SQL} AS latency_hist, max(latency_max_ms) AS latency_max_ms
     FROM parts GROUP BY 1 ORDER BY 1`,
    [serviceId, days, stepSeconds]
  );
  return rows;
}
