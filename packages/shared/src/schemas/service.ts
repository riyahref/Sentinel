import { z } from "zod";

const DEFAULT_TIMEOUT_MS = 5000;

const name = z.string().trim().min(1, "Name is required").max(100, "Use at most 100 characters");
const url = z.string().url("URL must be a valid URL");
const checkIntervalSeconds = z.number().int().min(5).max(86_400);
const expectedStatusCode = z.number().int().min(100).max(599);
const timeoutMs = z.number().int().min(100).max(60_000);

export function isTimeoutBelowInterval(timeout: number, intervalSeconds: number): boolean {
  return timeout < intervalSeconds * 1000;
}

export const TIMEOUT_NOT_BELOW_INTERVAL = "timeoutMs must be below the check interval";

export const createServiceSchema = z
  .object({
    name,
    url,
    checkIntervalSeconds: checkIntervalSeconds.optional().default(30),
    expectedStatusCode: expectedStatusCode.optional().default(200),
    timeoutMs: timeoutMs.optional(),
  })
  .transform((input) => ({
    ...input,
    // Only an omitted timeout is adjusted. One the caller sent is accepted or rejected as it is.
    timeoutMs: input.timeoutMs ?? Math.min(DEFAULT_TIMEOUT_MS, (input.checkIntervalSeconds - 1) * 1000),
  }))
  .refine((input) => isTimeoutBelowInterval(input.timeoutMs, input.checkIntervalSeconds), {
    path: ["timeoutMs"],
    message: TIMEOUT_NOT_BELOW_INTERVAL,
  });

export type CreateServiceInput = z.infer<typeof createServiceSchema>;

/** The service layer compares timeout and interval, because one of them may only be in the database. */
export const updateServiceSchema = z
  .object({ name, url, checkIntervalSeconds, expectedStatusCode, timeoutMs, aiEnabled: z.boolean() })
  .partial()
  .refine((change) => Object.values(change).some((value) => value !== undefined), "Send at least one field to change");

export type UpdateServiceInput = z.infer<typeof updateServiceSchema>;
