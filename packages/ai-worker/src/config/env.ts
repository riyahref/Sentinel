import { aiDatabasePassword, isAiEnabled, readAiLimits } from "@sentinel/platform";
import { z } from "zod";

const optional = z.string().trim().optional().transform((value) => value || undefined);

const envSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  REDIS_URL: z.string().default("redis://localhost:6379"),
  GROQ_API_KEY: optional,
  GROQ_MODEL: optional.transform((value) => value ?? "openai/gpt-oss-120b"),
  // Another address only for a proxy of your own, and for tests. The key is sent there.
  GROQ_BASE_URL: optional.transform((value) => value ?? "https://api.groq.com/openai/v1"),
});

function read() {
  try {
    return {
      ...envSchema.parse(process.env),
      aiEnabled: isAiEnabled(),
      limits: readAiLimits(),
      databasePassword: aiDatabasePassword(),
    };
  } catch (error) {
    // Names only. A value could be a secret.
    const problems = error instanceof z.ZodError ? error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ") : (error as Error).message;
    console.error(`FATAL: Environment validation failed - ${problems}`);
    process.exit(1);
  }
}

export const env = read();
