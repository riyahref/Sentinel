import { env, isProduction } from "./env";

const DEVELOPMENT_ORIGINS = "http://localhost:3001,http://127.0.0.1:3001";

function parseOrigins(value: string): string[] {
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const url = URL.canParse(entry) ? new URL(entry) : null;
      if (!url || !["http:", "https:"].includes(url.protocol) || url.origin !== entry.replace(/\/$/, "").toLowerCase()) {
        throw new Error(`ALLOWED_ORIGINS: "${entry}" is not an origin such as https://sentinel.example.com`);
      }
      return url.origin;
    });
}

/** The addresses the dashboard is opened at. Only these may use the refresh cookie or open a socket. */
export const allowedOrigins: ReadonlySet<string> = new Set(
  parseOrigins(env.ALLOWED_ORIGINS ?? (isProduction ? "" : DEVELOPMENT_ORIGINS))
);

export function isAllowedOrigin(origin: string | undefined): boolean {
  return origin !== undefined && allowedOrigins.has(origin);
}
