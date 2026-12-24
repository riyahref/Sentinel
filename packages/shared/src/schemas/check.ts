import { z } from "zod";

export const checkResultSchema = z.object({
  serviceId: z.string().uuid("serviceId must be a valid UUID"),
  checkedAt: z.string().datetime("checkedAt must be a valid ISO datetime string"),
  statusCode: z.number().int().nullable().optional(),
  latencyMs: z.number().int().nonnegative(),
  success: z.boolean(),
  errorMessage: z.string().nullable().optional(),
  /** Why no response arrived, such as ENOTFOUND or ETIMEDOUT. */
  errorCode: z.string().max(100).nullable().optional(),
});

export type CheckResultInput = z.infer<typeof checkResultSchema>;
