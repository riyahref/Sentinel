export interface ErrorRecord {
  occurredAt?: Date | string;
}

export interface ErrorRateConfig {
  maxErrors: number;
}

/**
 * Evaluates whether the number of recent errors exceeds `maxErrors`.
 */
export function evaluateErrorRateThreshold(
  recentErrors: ErrorRecord[],
  config: ErrorRateConfig
): boolean {
  if (!config || typeof config.maxErrors !== "number" || config.maxErrors < 0) {
    return false;
  }
  return recentErrors.length > config.maxErrors;
}
