import { readAiLimits } from "@sentinel/platform";
import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  REDIS_URL: z.string().min(1, "REDIS_URL is required"),
  /** Called every minute while everything works. Compose passes an empty text when it isn't set. */
  HEARTBEAT_URL: z.union([z.literal(""), z.url()], "HEARTBEAT_URL must be a URL").optional().transform((url) => url || undefined),
  WEEKLY_TEST_MESSAGE: z.enum(["true", "false", ""]).optional().transform((value) => value !== "false"),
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

/** The limits only serve to warn before they are reached. */
export const env = { ...parsed.data, aiLimits: readAiLimits() };
