import { CheckRecord } from "./consecutiveFailures";

export interface LatencyP95Config {
  thresholdMs: number;
  sampleWindow?: number;
}

/**
 * Evaluates whether the 95th percentile latency of the most recent successful checks exceeds `thresholdMs`.
 * Failed checks are ignored: a refused connection is quick and a timeout slow, and neither is a latency.
 * With fewer than `sampleWindow` of them there is no result yet.
 * Expects `recentChecks` to be ordered most recent first (index 0 is newest).
 */
export function evaluateLatencyP95Threshold(
  recentChecks: CheckRecord[],
  config: LatencyP95Config
): boolean {
  if (!config || typeof config.thresholdMs !== "number" || config.thresholdMs <= 0) {
    return false;
  }
  if (!recentChecks || recentChecks.length === 0) {
    return false;
  }

  const sampleWindow = config.sampleWindow && config.sampleWindow > 0 ? config.sampleWindow : 10;
  const latencies = recentChecks
    .filter((check) => check.success)
    .map((check) => check.latencyMs)
    .filter((latency): latency is number => typeof latency === "number" && !isNaN(latency))
    .slice(0, sampleWindow)
    .sort((a, b) => a - b);

  if (latencies.length < sampleWindow) {
    return false;
  }

  const p95Index = Math.ceil(0.95 * latencies.length) - 1;
  const p95Latency = latencies[Math.max(0, p95Index)];

  return p95Latency > config.thresholdMs;
}
