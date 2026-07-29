import { z } from "zod";

export const alertRuleTypeSchema = z.enum([
  "consecutive_failures",
  "latency_p95_threshold",
  "error_rate_threshold",
]);

export type AlertRuleType = z.infer<typeof alertRuleTypeSchema>;

export const createAlertRuleSchema = z.object({
  type: alertRuleTypeSchema,
  config: z.record(z.string(), z.any()),
  enabled: z.boolean().optional().default(true),
});

export type CreateAlertRuleInput = z.infer<typeof createAlertRuleSchema>;

export const updateAlertRuleSchema = z.object({
  type: alertRuleTypeSchema.optional(),
  config: z.record(z.string(), z.any()).optional(),
  enabled: z.boolean().optional(),
});

export type UpdateAlertRuleInput = z.infer<typeof updateAlertRuleSchema>;
