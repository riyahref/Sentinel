import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  REDIS_URL: z.string().min(1, "REDIS_URL is required"),
  // Not set and empty differ: see createAddressPolicy.
  MONITOR_ALLOWED_PRIVATE_CIDRS: z.string().optional(),
  MONITOR_MAX_IN_FLIGHT: z.coerce.number().int().positive().default(50),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const missingOrInvalid = parsed.error.issues
    .map((issue) => {
      const field = issue.path.join(".");
      return `${field}: ${issue.message}`;
    })
    .join("; ");

  console.error(`FATAL: Environment validation failed - ${missingOrInvalid}`);
  process.exit(1);
}

export const env = parsed.data;
