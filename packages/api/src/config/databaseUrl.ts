/** Apart from env.ts, so maintenance scripts need only a database and none of the API's other settings. */
export function requireDatabaseUrl(): string {
  const value = process.env.DATABASE_URL;
  if (!value) {
    console.error("FATAL: DATABASE_URL is required");
    process.exit(1);
  }
  return value;
}
