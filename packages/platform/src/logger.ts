import pino, { DestinationStream, Logger } from "pino";

const SECRET_KEYS = [
  "password", "currentPassword", "newPassword", "password_hash", "token", "accessToken", "refreshToken", "token_hash",
  "apiKey", "api_key_hash", "authorization", "cookie", "x-sentinel-key", "connectionString",
];

/** JSON logs to stdout. The redaction is a safety net: secrets shouldn't be passed to a logger at all. */
export function createLogger(destination?: DestinationStream): Logger {
  const options: pino.LoggerOptions = {
    level: "info",
    base: undefined,
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: SECRET_KEYS.flatMap((key) => [`["${key}"]`, `*["${key}"]`]),
  };
  return destination ? pino(options, destination) : pino(options);
}

/** For logging a monitored URL, whose query string or user info may hold a token. */
export function withoutQuery(url: string): string {
  try {
    const { origin, pathname } = new URL(url);
    return origin + pathname;
  } catch {
    return "invalid URL";
  }
}
