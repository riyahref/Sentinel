import { z } from "zod";

const envSchema = z.object({
  REDIS_URL: z.string().default("redis://localhost:6379"),
  SLACK_WEBHOOK_URL: z.string().optional(),
});

export function validateEnv() {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    console.error("FATAL: Notifier Environment validation failed", result.error.format());
    process.exit(1);
  }
  return result.data;
}

export const env = validateEnv();
