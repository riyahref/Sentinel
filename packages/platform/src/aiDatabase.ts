/** The two database roles of the AI worker. Created by the API's migration step, see packages/api/src/db/aiRoles.ts. */
export const AI_READ_ROLE = "sentinel_ai_read";
export const AI_WRITE_ROLE = "sentinel_ai_write";

const DEVELOPMENT_PASSWORD = "sentinel-ai-development";

/** Production has no default, like every other password there. */
export function aiDatabasePassword(settings: NodeJS.ProcessEnv = process.env): string {
  const password = settings.AI_DATABASE_PASSWORD;
  if (password) return password;
  if (settings.NODE_ENV === "production") {
    throw new Error("AI_DATABASE_PASSWORD is not set. Create one with: openssl rand -hex 32");
  }
  return DEVELOPMENT_PASSWORD;
}

/** The same database, but with a restricted role instead of the user in the address. */
export function aiDatabaseUrl(databaseUrl: string, role: string, password: string): string {
  const url = new URL(databaseUrl);
  url.username = role;
  url.password = encodeURIComponent(password);
  return url.toString();
}
