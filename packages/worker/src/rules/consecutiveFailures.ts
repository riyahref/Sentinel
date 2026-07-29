export interface CheckRecord {
  success: boolean;
  latencyMs?: number;
  checkedAt?: Date | string;
}

export interface ConsecutiveFailuresConfig {
  count: number;
}

/**
 * Evaluates if the N most recent checks for a service are all failures.
 * Expects `recentChecks` to be ordered most recent first (index 0 is newest).
 */
export function evaluateConsecutiveFailures(
  recentChecks: CheckRecord[],
  config: ConsecutiveFailuresConfig
): boolean {
  if (!config || typeof config.count !== "number" || config.count <= 0) {
    return false;
  }
  if (recentChecks.length < config.count) {
    return false;
  }
  const targetWindow = recentChecks.slice(0, config.count);
  return targetWindow.every((check) => check.success === false);
}
