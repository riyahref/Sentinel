import { AlertRuleType } from "./api";
import { formatDuration } from "./format";

interface RuleField {
  key: string;
  label: string;
  initial: number;
}

export const RULE_TYPES: Record<AlertRuleType, { label: string; fields: RuleField[] }> = {
  consecutive_failures: { label: "Failed checks in a row", fields: [{ key: "count", label: "Failures", initial: 3 }] },
  latency_p95_threshold: {
    label: "Slow responses (p95)",
    fields: [
      { key: "thresholdMs", label: "Threshold (ms)", initial: 1000 },
      { key: "sampleWindow", label: "Checks", initial: 10 },
    ],
  },
  error_rate_threshold: {
    label: "Reported errors",
    fields: [
      { key: "maxErrors", label: "Errors", initial: 5 },
      { key: "windowSeconds", label: "Window (sec)", initial: 300 },
    ],
  },
};

export function describeRule(type: string, config: Record<string, number>): string {
  switch (type) {
    case "consecutive_failures":
      return `${config.count} failed checks in a row`;
    case "latency_p95_threshold":
      return `Slow answers: p95 above ${config.thresholdMs} ms over ${config.sampleWindow ?? 10} checks`;
    case "error_rate_threshold":
      return `More than ${config.maxErrors} errors in ${formatDuration((config.windowSeconds ?? 300) * 1000)}`;
    default:
      return type;
  }
}

const SUMMARY = /breached rule '(\w+)' \((\{.*\})\)$/;

/** The rule in the summary that the worker writes, in plain words. Any other summary stays as it is. */
export function whatHappened(summary: string): string {
  const [, type, config] = SUMMARY.exec(summary) ?? [];
  if (!type) return summary;
  try {
    return describeRule(type, JSON.parse(config));
  } catch {
    return summary;
  }
}
