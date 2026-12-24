import Redis from "ioredis";
import { env } from "./env";

/** Fails fast instead of queueing, because ResultPublisher keeps what couldn't be sent, up to a limit. */
export const redis = new Redis(env.REDIS_URL, {
  enableOfflineQueue: false,
  maxRetriesPerRequest: 0,
  commandTimeout: 5000,
});

// ioredis reconnects by itself. Without a listener it prints every attempt.
redis.on("error", () => {});
