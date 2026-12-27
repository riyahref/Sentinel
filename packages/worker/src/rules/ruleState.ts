import { CheckRecord, ConsecutiveFailuresConfig, evaluateConsecutiveFailures } from "./consecutiveFailures";
import { LatencyP95Config, evaluateLatencyP95Threshold } from "./latencyP95Threshold";

/** `unclear` neither opens an incident nor counts towards recovery. */
export type RuleState = "breached" | "healthy" | "unclear";

/** Newest first. A failing service hasn't recovered, even while the failures are still too few to alert. */
export function assessConsecutiveFailures(checks: CheckRecord[], config: ConsecutiveFailuresConfig): RuleState {
  if (evaluateConsecutiveFailures(checks, config)) return "breached";
  return checks[0]?.success ? "healthy" : "unclear";
}

/** Takes successful checks only, newest first. Too few of them say nothing about latency. */
export function assessLatency(successes: CheckRecord[], config: Required<LatencyP95Config>): RuleState {
  if (evaluateLatencyP95Threshold(successes, config)) return "breached";
  return successes.length >= config.sampleWindow ? "healthy" : "unclear";
}

export interface RecoveryProgress {
  healthy_streak: number;
  last_evaluated_check_at: Date | null;
}

/**
 * Returns the progress after one more evaluation, or null when it brings nothing new: the same check
 * evaluated again, or a late one. `minGapMs` spaces out evaluations that don't depend on checks.
 */
export function advanceRecovery(
  progress: RecoveryProgress,
  state: RuleState,
  evaluatedAt: Date,
  minGapMs = 0
): RecoveryProgress | null {
  const { healthy_streak: streak, last_evaluated_check_at: last } = progress;
  if (last && evaluatedAt.getTime() <= last.getTime()) return null;
  if (state !== "healthy") return { healthy_streak: 0, last_evaluated_check_at: evaluatedAt };
  if (last && streak > 0 && evaluatedAt.getTime() < last.getTime() + minGapMs) return null;
  return { healthy_streak: streak + 1, last_evaluated_check_at: evaluatedAt };
}
