import type Redis from "ioredis";
import { CHECKS_STREAM_NAME, CheckResultInput } from "@sentinel/shared";
import { addToStream, describeError } from "@sentinel/platform";
import { logger } from "../config/logger";

const MAX_WAITING = 1000;

/**
 * Sends results to the worker. While Redis is down it keeps the newest ones and sends them later. A
 * result can be sent twice when an answer is lost, which is harmless: the worker stores it once.
 */
export class ResultPublisher {
  /** Results that no longer fitted. They show as missing coverage. */
  dropped = 0;
  private readonly queue: CheckResultInput[] = [];
  private flushing: Promise<void> | null = null;

  constructor(private readonly redis: Redis) {
    redis.on("ready", () => void this.flush());
  }

  get waiting(): number {
    return this.queue.length;
  }

  publish(result: CheckResultInput): Promise<void> {
    if (this.queue.length >= MAX_WAITING) {
      this.queue.shift();
      this.dropped++;
    }
    this.queue.push(result);
    return this.flush();
  }

  /** Never rejects. What can't be sent now stays for the next call. */
  flush(): Promise<void> {
    this.flushing ??= this.sendAll().finally(() => (this.flushing = null));
    return this.flushing;
  }

  private async sendAll(): Promise<void> {
    while (this.queue.length > 0) {
      const next = this.queue[0];
      try {
        await addToStream(this.redis, CHECKS_STREAM_NAME, next);
      } catch (error) {
        logger.error(
          { error: describeError(error), waiting: this.queue.length, dropped: this.dropped },
          "Redis is unavailable. Check results wait in memory"
        );
        return;
      }
      // It may have been dropped meanwhile.
      if (this.queue[0] === next) this.queue.shift();
    }
  }
}
