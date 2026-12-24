import { API_STATS_TTL_SECONDS, Histogram, apiStatsKey } from "@sentinel/platform";
import { logger } from "../config/logger";
import { redis } from "../config/redis";

const FLUSH_MS = 10_000;

const duration = new Histogram({
  name: "sentinel_http_request_duration_seconds",
  help: "Time until a response was sent",
  labelNames: ["method", "route", "status"],
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
});

let requests = 0;
let errors = 0;

/** `route` is the pattern, not the path: a path holds IDs, and each would become a series of its own. */
export function countRequest(method: string, route: string, status: number, seconds: number): void {
  duration.observe({ method, route, status }, seconds);
  requests++;
  if (status >= 500) errors++;
}

/** Adds the counts to those of other API processes. The worker alerts when too many requests fail. */
export async function flushRequestStats(): Promise<void> {
  // Commands would queue up during an outage.
  if (requests === 0 || redis.status !== "ready") return;
  const key = apiStatsKey(Math.floor(Date.now() / 60_000));
  const counts = { requests, errors };
  requests = errors = 0;
  try {
    await redis
      .multi()
      .hincrby(key, "requests", counts.requests)
      .hincrby(key, "errors", counts.errors)
      .expire(key, API_STATS_TTL_SECONDS)
      .exec();
  } catch (error) {
    logger.warn({ error: (error as Error).message }, "Failed to store the request counts");
  }
}

export function startRequestStats(): void {
  setInterval(() => void flushRequestStats(), FLUSH_MS).unref();
}
