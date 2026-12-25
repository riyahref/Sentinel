export type ServiceStatus = "UP" | "DOWN" | "DEGRADED" | "UNKNOWN";

const SLOW_CHECK_MS = 1000;

/** Percentage with two decimals, or null without checks: missing data is not good data. */
export function calculateUptimePercentage({ total, ok }: { total: number; ok: number }): number | null {
  if (total === 0) {
    return null;
  }
  return Math.round((ok / total) * 10000) / 100;
}

/** As shareCovered, for checks that all had this interval. */
export function calculateCoverage(input: {
  total: number;
  intervalSeconds: number;
  windowSeconds: number;
  ageSeconds: number;
}): number {
  return shareCovered({ ...input, coveredSeconds: input.total * input.intervalSeconds });
}

/**
 * Share of the window, from 0 to 1, that checks account for. The window starts at service creation for a
 * younger service. Rollups know the interval that was in force at each check. Raw checks count with the
 * current one, which can distort the 24 hours after a change.
 */
export function shareCovered(input: { coveredSeconds: number; windowSeconds: number; ageSeconds: number }): number {
  if (input.coveredSeconds === 0) {
    return 0;
  }
  const window = Math.min(input.windowSeconds, input.ageSeconds);
  const share = input.coveredSeconds / window;
  return window > 0 && share < 1 ? Math.round(share * 10000) / 10000 : 1;
}

export function determineStatus(input: {
  latestCheck: { success: boolean; latency_ms: number | null } | null;
  isStale: boolean;
  hasOpenIncident: boolean;
}): ServiceStatus {
  if (!input.latestCheck || input.isStale) {
    return "UNKNOWN";
  }
  if (!input.latestCheck.success) {
    return "DOWN";
  }
  return input.hasOpenIncident || (input.latestCheck.latency_ms ?? 0) > SLOW_CHECK_MS ? "DEGRADED" : "UP";
}
