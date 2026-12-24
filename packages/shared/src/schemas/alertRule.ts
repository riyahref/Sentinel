import { z } from "zod";

export const alertRuleTypeSchema = z.enum([
  "consecutive_failures",
  "latency_p95_threshold",
  "error_rate_threshold",
]);

export type AlertRuleType = z.infer<typeof alertRuleTypeSchema>;

const DEFAULT_COUNT = 3;
const DEFAULT_THRESHOLD_MS = 500;
const DEFAULT_SAMPLE_WINDOW = 10;
const DEFAULT_MAX_ERRORS = 5;
const DEFAULT_WINDOW_SECONDS = 300;

/** Limits for configs sent to the API. The main threshold is required, so a misspelt name is noticed. */
export const alertRuleConfigSchemas = {
  consecutive_failures: z.object({
    count: z.number().int().min(1).max(20),
  }),
  latency_p95_threshold: z.object({
    thresholdMs: z.number().int().min(1).max(60_000),
    sampleWindow: z.number().int().min(5).max(200).optional().default(DEFAULT_SAMPLE_WINDOW),
  }),
  error_rate_threshold: z.object({
    maxErrors: z.number().int().min(1).max(100_000),
    windowSeconds: z.number().int().min(60).max(3600).optional().default(DEFAULT_WINDOW_SECONDS),
  }),
};

const enabled = z.boolean().optional().default(true);
const recoveryCount = z.number().int().min(1).max(20);
/** Healthy evaluations in a row before an incident resolves. */
const newRecoveryCount = recoveryCount.optional().default(2);

export const createAlertRuleSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("consecutive_failures"),
    config: alertRuleConfigSchemas.consecutive_failures,
    enabled,
    recoveryCount: newRecoveryCount,
  }),
  z.object({
    type: z.literal("latency_p95_threshold"),
    config: alertRuleConfigSchemas.latency_p95_threshold,
    enabled,
    recoveryCount: newRecoveryCount,
  }),
  z.object({
    type: z.literal("error_rate_threshold"),
    config: alertRuleConfigSchemas.error_rate_threshold,
    enabled,
    recoveryCount: newRecoveryCount,
  }),
]);

export type CreateAlertRuleInput = z.infer<typeof createAlertRuleSchema>;

/** The config is checked against the rule's type later, because the type may only be known from the database. */
export const updateAlertRuleSchema = z.object({
  type: alertRuleTypeSchema.optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  enabled: z.boolean().optional(),
  recoveryCount: recoveryCount.optional(),
});

export type UpdateAlertRuleInput = z.infer<typeof updateAlertRuleSchema>;

export type StoredRuleCondition =
  | { type: "consecutive_failures"; count: number }
  | { type: "latency_p95_threshold"; thresholdMs: number; sampleWindow: number }
  | { type: "error_rate_threshold"; maxErrors: number; windowSeconds: number };

// Rules stored before the limits above existed keep running when they still make sense.
const storedNumber = (fallback: number) =>
  z.preprocess((value) => value || fallback, z.number().positive().max(2_147_483_647));
const storedCount = (fallback: number) =>
  z.preprocess((value) => Number(value || fallback), z.number().int().positive().max(2_147_483_647));

const storedConfigSchemas = {
  consecutive_failures: z.object({ count: storedNumber(DEFAULT_COUNT).pipe(z.number().int()) }),
  latency_p95_threshold: z.object({
    thresholdMs: storedNumber(DEFAULT_THRESHOLD_MS),
    sampleWindow: storedCount(DEFAULT_SAMPLE_WINDOW),
  }),
  error_rate_threshold: z.object({
    maxErrors: storedNumber(DEFAULT_MAX_ERRORS),
    windowSeconds: storedCount(DEFAULT_WINDOW_SECONDS),
  }),
};

/**
 * Reads a config from the database, filling in the defaults the worker has always used for missing
 * fields. Returns null when the rule can't be evaluated.
 */
export function readStoredRuleCondition(type: string, config: unknown): StoredRuleCondition | null {
  const ruleType = alertRuleTypeSchema.safeParse(type);
  if (!ruleType.success) {
    return null;
  }
  const source = typeof config === "object" && config !== null ? config : {};
  const parsed = storedConfigSchemas[ruleType.data].safeParse(source);
  return parsed.success ? ({ type: ruleType.data, ...parsed.data } as StoredRuleCondition) : null;
}
