import Redis from "ioredis";
import { env } from "./env";

/** Only used to tell open dashboards about a change, so it never waits for Redis. */
export const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1 });
