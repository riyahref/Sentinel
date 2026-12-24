import { AlertRuleType } from "./api";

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
      return `p95 latency above ${config.thresholdMs} ms over ${config.sampleWindow ?? 10} checks`;
    case "error_rate_threshold":
      return `More than ${config.maxErrors} errors in ${config.windowSeconds ?? 300} seconds`;
    default:
      return type;
  }
}
