import { z } from "zod";

const envSchema = z.object({
  PORT: z.coerce.number().int().positive("PORT must be a positive integer"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  REDIS_URL: z.string().min(1, "REDIS_URL is required"),
  JWT_SECRET: z.string().min(1, "JWT_SECRET is required").default("sentinel-jwt-access-secret-key-2026"),
  JWT_REFRESH_SECRET: z.string().min(1, "JWT_REFRESH_SECRET is required").default("sentinel-jwt-refresh-secret-key-2026"),
  JWT_EXPIRES_IN: z.string().default("15m"),
  JWT_REFRESH_EXPIRES_IN: z.string().default("7d"),
  // Not set and empty differ: see createAddressPolicy.
  MONITOR_ALLOWED_PRIVATE_CIDRS: z.string().optional(),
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
