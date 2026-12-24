import { createHash } from "crypto";
import Redis from "ioredis";
import { logger } from "../config/logger";

export interface Limit {
  name: string;
  perMinute: number;
  /** How many may arrive at once. The bucket never holds more. */
  burst: number;
}

const MS_PER_MINUTE = 60_000;
const COMMAND_TIMEOUT_MS = 500;
const REDIS_RETRY_MS = 1000;

/**
 * A token bucket, in one script so parallel requests can't both take the last token. Returns 0, or
 * the milliseconds until the next token. The key disappears when the bucket would be full again.
 */
const TAKE_TOKEN = `
local burst, perMs, now = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3])
local bucket = redis.call('HMGET', KEYS[1], 'tokens', 'at')
local tokens, at = tonumber(bucket[1]) or burst, tonumber(bucket[2]) or now
tokens = math.min(burst, tokens + math.max(0, now - at) * perMs)
local wait = 0
if tokens >= 1 then tokens = tokens - 1 else wait = math.ceil((1 - tokens) / perMs) end
redis.call('HSET', KEYS[1], 'tokens', string.format('%.6f', tokens), 'at', string.format('%d', now))
redis.call('PEXPIRE', KEYS[1], math.ceil((burst - tokens) / perMs))
return wait`;

/** Counts in Redis, and in this process while Redis doesn't answer, so a limit never disappears with it. */
export class RateLimiter {
  private readonly memory = new Map<string, { tokens: number; at: number }>();
  private redisPausedUntil = 0;

  constructor(
    private readonly redis: Redis,
    private readonly now: () => number = Date.now,
    private readonly maxEntries = 10_000
  ) {}

  /** A connection that fails fast. The shared one waits for Redis to return, and requests would wait with it. */
  static connect(url: string): Redis {
    const client = new Redis(url, {
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
      commandTimeout: COMMAND_TIMEOUT_MS,
      retryStrategy: () => REDIS_RETRY_MS,
    });
    client.on("error", (error) => logger.debug({ reason: error.message }, "Rate limits can't reach Redis"));
    return client;
  }

  get entriesInMemory(): number {
    return this.memory.size;
  }

  /** Returns 0 when the caller may go on, or else the milliseconds to wait. */
  async consume(limit: Limit, caller: string): Promise<number> {
    // Hashed, because callers include email addresses.
    const key = `ratelimit:${limit.name}:${createHash("sha256").update(caller).digest("hex")}`;
    if (Date.now() >= this.redisPausedUntil) {
      try {
        const perMs = limit.perMinute / MS_PER_MINUTE;
        return Number(await this.redis.eval(TAKE_TOKEN, 1, key, limit.burst, perMs, this.now()));
      } catch (error) {
        this.redisPausedUntil = Date.now() + REDIS_RETRY_MS;
        logger.warn({ reason: (error as Error).message }, "Redis doesn't answer. Counting rate limits in memory");
      }
    }
    return this.consumeInMemory(limit, key);
  }

  private consumeInMemory({ perMinute, burst }: Limit, key: string): number {
    const perMs = perMinute / MS_PER_MINUTE;
    const now = this.now();
    const bucket = this.memory.get(key) ?? { tokens: burst, at: now };
    const tokens = Math.min(burst, bucket.tokens + Math.max(0, now - bucket.at) * perMs);
    const allowed = tokens >= 1;

    // Deleted first, so the map stays ordered by last use and the oldest entry goes when it is full.
    this.memory.delete(key);
    this.memory.set(key, { tokens: allowed ? tokens - 1 : tokens, at: now });
    if (this.memory.size > this.maxEntries) {
      this.memory.delete(this.memory.keys().next().value as string);
    }
    return allowed ? 0 : Math.ceil((1 - tokens) / perMs);
  }
}
