import { randomBytes } from "crypto";
import { z } from "zod";
import { logger } from "./logger";
import { describeUnsafeSecret } from "./secrets";

function fail(problem: string): never {
  console.error(`FATAL: Environment validation failed - ${problem}`);
  process.exit(1);
}

const envSchema = z.object({
  NODE_ENV: z.string().default("development"),
  PORT: z.coerce.number().int().positive("PORT must be a positive integer"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  REDIS_URL: z.string().min(1, "REDIS_URL is required"),
  JWT_SECRET: z.string().optional(),
  JWT_EXPIRES_IN: z.string().default("15m"),
  // Comma-separated. See origins.ts.
  ALLOWED_ORIGINS: z.string().optional(),
  // Without a proxy in front, X-Forwarded-For is whatever the client sends, so it is ignored by default.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(1).default(0),
  // Not set and empty differ: see createAddressPolicy.
  MONITOR_ALLOWED_PRIVATE_CIDRS: z.string().optional(),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  fail(parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "));
}

export const isProduction = parsed.data.NODE_ENV === "production";

/** Production refuses an unsafe secret. Elsewhere it is used with a warning, and a missing one is generated. */
function signingSecret(name: string, value: string | undefined): string {
  const problem = describeUnsafeSecret(value);
  if (value && !problem) {
    return value;
  }
  if (isProduction) {
    fail(`${name} ${problem}. Create one with: openssl rand -hex 32`);
  }
  if (value) {
    logger.warn(`${name} ${problem}. This is allowed in development only.`);
    return value;
  }
  logger.warn(`${name} ${problem}. Using a random one, so everyone has to sign in again after a restart.`);
  return randomBytes(32).toString("hex");
}

if (isProduction && !parsed.data.ALLOWED_ORIGINS) {
  fail("ALLOWED_ORIGINS: set it to the dashboard's address, such as https://sentinel.example.com");
}

export const env = {
  ...parsed.data,
  JWT_SECRET: signingSecret("JWT_SECRET", parsed.data.JWT_SECRET),
};
