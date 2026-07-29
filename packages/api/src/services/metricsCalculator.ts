export interface SimpleCheck {
  success: boolean;
  latency_ms?: number | null;
}

/**
  Pure calculation function for service uptime percentage.
  Returns percentage rounded to 2 decimal places.
 */
export function calculateUptimePercentage(checks: SimpleCheck[]): number {
  if (!checks || checks.length === 0) {
    return 100.0;
  }
  const successfulCount = checks.filter((c) => c.success).length;
  const percentage = (successfulCount / checks.length) * 100;
  return Math.round(percentage * 100) / 100;
}

/**
  Pure calculation function for latency percentiles (p50, p95, p99).
  Sorts valid latencies and returns nearest rank percentiles.
 */
export function calculateLatencyPercentiles(checks: SimpleCheck[]): {
  p50: number;
  p95: number;
  p99: number;
} {
  if (!checks || checks.length === 0) {
    return { p50: 0, p95: 0, p99: 0 };
  }

  const latencies = checks
    .map((c) => c.latency_ms)
    .filter((l): l is number => typeof l === "number" && !isNaN(l))
    .sort((a, b) => a - b);

  if (latencies.length === 0) {
    return { p50: 0, p95: 0, p99: 0 };
  }

  const getPercentile = (p: number) => {
    const idx = Math.ceil((p / 100) * latencies.length) - 1;
    const boundedIdx = Math.max(0, Math.min(latencies.length - 1, idx));
    return latencies[boundedIdx];
  };

  return {
    p50: getPercentile(50),
    p95: getPercentile(95),
    p99: getPercentile(99),
  };
}
