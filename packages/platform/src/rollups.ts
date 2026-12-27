/** Upper bounds of the first 17 slots of a latency histogram. The 18th holds everything slower. */
export const LATENCY_BOUNDS_MS = [10, 25, 50, 75, 100, 150, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 5000, 10_000, 30_000];
const SLOTS = LATENCY_BOUNDS_MS.length + 1;

/** From 1, as Postgres counts array elements. */
export function latencySlot(latencyMs: number): number {
  const index = LATENCY_BOUNDS_MS.findIndex((bound) => latencyMs <= bound);
  return index === -1 ? SLOTS : index + 1;
}

export const singleLatency = (latencyMs: number) => Array.from({ length: SLOTS }, (_, n) => (n + 1 === latencySlot(latencyMs) ? 1 : 0));

/** Start of the time slot of `width` that holds `time`. Every width in use divides a day, so days in UTC are never split. */
export const timeSlotSql = (width: string, time: string) => `date_bin(${width}, ${time}, '2000-01-01T00:00:00Z')`;
export const ROLLUP_WIDTH_SQL = "interval '5 minutes'";
/** In UTC. As a width of 24 hours, because date_trunc with a time zone is several times slower and runs for each row. */
export const startOfDaySql = (time: string) => timeSlotSql("interval '24 hours'", time);

const forEachSlot = (sql: (slot: number) => string) => `ARRAY[${Array.from({ length: SLOTS }, (_, n) => sql(n + 1)).join(", ")}]`;

/** Adds up the histograms of the rows in a group. Much faster than unnest. */
export const SUM_OF_HISTOGRAMS_SQL = `${forEachSlot((slot) => `sum(latency_hist[${slot}])`)}::int[]`;

/** Raw checks in the shape of 5-minute rollups. `intervalSeconds` is the time that one check stands for. */
export const rollupOfChecksSql = (condition: string, intervalSeconds: string) => `
  SELECT ${timeSlotSql(ROLLUP_WIDTH_SQL, "checked_at")} AS bucket, count(*)::int AS total, (count(*) FILTER (WHERE success))::int AS ok,
         (count(*) * ${intervalSeconds})::int AS covered_seconds,
         ${forEachSlot((slot) => `count(*) FILTER (WHERE slot = ${slot})`)}::int[] AS latency_hist, max(latency_ms) AS latency_max_ms
  FROM (SELECT checked_at, success, latency_ms,
               width_bucket(latency_ms, '{${LATENCY_BOUNDS_MS.map((bound) => bound + 1).join(",")}}'::int[]) + 1 AS slot
        FROM checks WHERE ${condition}) c
  GROUP BY 1`;

/**
 * Nearest rank, placed evenly within its slot. An estimate: only the slot is certain. Null without checks.
 * `maxMs` is the slowest check, which no percentile can pass.
 */
export function estimatePercentile(histogram: number[], share: number, maxMs: number): number | null {
  const total = histogram.reduce((sum, count) => sum + count, 0);
  if (total === 0) return null;
  const rank = Math.max(1, Math.ceil(share * total));
  let before = 0;
  for (const [index, count] of histogram.entries()) {
    if (before + count >= rank) {
      const lower = index === 0 ? 0 : LATENCY_BOUNDS_MS[index - 1];
      const upper = Math.min(maxMs, LATENCY_BOUNDS_MS[index] ?? maxMs);
      return Math.round(lower + ((upper - lower) * (rank - before)) / count);
    }
    before += count;
  }
  return maxMs;
}
