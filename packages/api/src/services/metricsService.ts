import { estimatePercentile } from "@sentinel/platform";
import * as metricsRepository from "../repositories/metricsRepository";
import { getServiceAge } from "../repositories/servicesRepository";
import { NotFoundError } from "../utils/errors";
import { calculateUptimePercentage, shareCovered } from "./metricsCalculator";

const MINUTE = 60;
const DAY = 86_400;

/** Every step divides a day and has at least one 5-minute row. The longest series has 362 points. */
const RANGES = {
  "24h": { days: 1, stepSeconds: 5 * MINUTE },
  "7d": { days: 7, stepSeconds: 30 * MINUTE },
  "30d": { days: 30, stepSeconds: 120 * MINUTE },
};

interface Point {
  t: Date;
  total: number;
  ok: number;
  p95: number | null;
}

/** With a point for every step, also without checks, so a chart shows a gap instead of a line across it. */
function fillGaps(points: Point[], windowSeconds: number, stepSeconds: number) {
  const known = new Map(points.map((point) => [point.t.getTime(), point]));
  const step = stepSeconds * 1000;
  const now = Date.now();
  const series = [];
  const first = Math.min(Math.floor((now - windowSeconds * 1000) / step) * step, points[0]?.t.getTime() ?? Infinity);
  for (let t = first; t <= Math.max(now, points.at(-1)?.t.getTime() ?? 0); t += step) {
    const { total, ok, p95 } = known.get(t) ?? { total: 0, ok: 0, p95: null };
    series.push({ t: new Date(t).toISOString(), total, ok, p95 });
  }
  return series;
}

/** Numbers of checks are always exact. Percentiles are exact for 24 hours, and estimates from histograms beyond that. */
export async function getMetrics(serviceId: string, range: keyof typeof RANGES) {
  const { days, stepSeconds } = RANGES[range];
  const [service, day, rows] = await Promise.all([
    getServiceAge(serviceId),
    range === "24h" ? metricsRepository.getDay(serviceId, stepSeconds) : null,
    range === "24h" ? [] : metricsRepository.getDays(serviceId, days, stepSeconds),
  ]);
  if (!service) {
    throw new NotFoundError("Service not found");
  }
  const windowSeconds = days * DAY;
  const result = (counts: { total: number; ok: number }, coveredSeconds: number, percentiles: (number | null)[], points: Point[]) => ({
    range,
    uptime: calculateUptimePercentage(counts),
    coverage: shareCovered({ coveredSeconds, windowSeconds, ageSeconds: service.age_seconds }),
    latency: { p50: percentiles[0], p95: percentiles[1], p99: percentiles[2], estimated: range !== "24h" },
    series: fillGaps(points, windowSeconds, stepSeconds),
  });

  if (day) {
    const { all, points } = day;
    return result(
      all, all.total * service.check_interval_seconds, all.percentiles ?? [null, null, null],
      points.map(({ t, total, ok, percentiles }) => ({ t, total, ok, p95: percentiles[1] }))
    );
  }
  const sum = (value: (row: metricsRepository.RollupPoint) => number) => rows.reduce((total, row) => total + value(row), 0);
  const histogram = (rows[0]?.latency_hist ?? []).map((_, slot) => sum((row) => row.latency_hist[slot]));
  const slowest = rows.reduce((max, row) => Math.max(max, row.latency_max_ms), 0);
  return result(
    { total: sum((row) => row.total), ok: sum((row) => row.ok) }, sum((row) => row.covered_seconds),
    [0.5, 0.95, 0.99].map((share) => estimatePercentile(histogram, share, slowest)),
    rows.map(({ t, total, ok, latency_hist, latency_max_ms }) => ({ t, total, ok, p95: estimatePercentile(latency_hist, 0.95, latency_max_ms) }))
  );
}

const DAILY_DAYS = 30;

/** For the strip of daily bars. Two lists of numbers per service, oldest day first, where a total of 0 means no data. */
export async function getDaily() {
  const [{ ids, today }, rows] = await Promise.all([metricsRepository.listServiceIds(), metricsRepository.getDailyCounts(DAILY_DAYS)]);
  const first = today.getTime() - (DAILY_DAYS - 1) * DAY * 1000;
  const empty = () => Array<number>(DAILY_DAYS).fill(0);
  const services = new Map(ids.map((id) => [id, { id, total: empty(), ok: empty() }]));
  for (const { service_id, day, total, ok } of rows) {
    const service = services.get(service_id);
    const index = (day.getTime() - first) / (DAY * 1000);
    // Neither is there when a service was added, or midnight passed, between the two queries.
    if (!service || index < 0 || index >= DAILY_DAYS) continue;
    service.total[index] = total;
    service.ok[index] = ok;
  }
  return { from: new Date(first).toISOString().slice(0, 10), days: DAILY_DAYS, services: [...services.values()] };
}
