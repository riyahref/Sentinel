import os from "os";
import type Redis from "ioredis";
import type { Logger } from "pino";
import { FailedMessage, moveToDeadLetters } from "./streams";
import { pause } from "./time";

const DEAD_CONSUMER_IDLE_MS = 24 * 60 * 60 * 1000;
const MAX_TRANSIENT_RETRIES = 5;
const ATTEMPTS_TTL_SECONDS = 7 * 24 * 60 * 60;

export interface StreamMessage {
  stream: string;
  id: string;
  payload: unknown;
  /** How often a consumer began to handle this message, this time included. */
  deliveries: number;
}

/** The message can never succeed. It goes to the dead letters at once. */
export class PoisonMessageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PoisonMessageError";
  }
}

export interface StreamConsumerOptions {
  redis: Redis;
  group: string;
  /** The same after a restart, so a process finds its own unfinished messages. See consumerName(). */
  consumer: string;
  streams: string[];
  handle(message: StreamMessage): Promise<void>;
  /** Messages read together with the same key are handled once, as the last of them. */
  batchKey?(message: StreamMessage): string | null;
  /** Errors caused by something the handler depends on, such as Postgres being down. */
  isTransient?(error: unknown): boolean;
  /** Rejects while that dependency is unavailable. Nothing is read until it resolves. */
  checkDependency?(): Promise<unknown>;
  onDeadLetter?(stream: string): void;
  logger: Logger;
  batchSize?: number;
  blockMs?: number;
  /** How often to look for messages a dead consumer left behind, and how long they must have been idle. */
  claimIntervalMs?: number;
  claimIdleMs?: number;
  maxDeliveries?: number;
  /** First and longest pause while a dependency is down. */
  outageDelayMs?: { min: number; max: number };
}

/** A container keeps its host name when it restarts. A random name would leave a dead consumer behind each time. */
export const consumerName = (service: string) => `${service}-${os.hostname()}`;

interface RawMessage {
  stream: string;
  id: string;
  /** Null when the entry was trimmed while it was pending. */
  fields: string[] | null;
  /** As counted by Redis, for everything read together: also for messages that nobody began to handle. */
  deliveries: number;
}

interface Group {
  message: StreamMessage;
  text: string;
  ids: string[];
  redelivered: string[];
}

type StreamReply = Array<[string, Array<[string, string[] | null]>]> | null;

/** Text for logs and dead letters. Database errors can quote the failing row, so only their code is kept. */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return "Unknown error";
  }
  const { code } = error as { code?: unknown };
  return typeof code === "string" ? `${error.name} (${code})` : error.message.slice(0, 500);
}

/**
 * Reads Redis Streams with at-least-once delivery: a message is acknowledged only after it was
 * handled, and one left behind by a crash is taken over by another consumer.
 */
export class StreamConsumer {
  /** Blocking reads need a connection of their own, because they delay everything else on it. */
  private readonly reader: Redis;
  private signal!: AbortSignal;
  private nextClaimAt = 0;

  private readonly batchSize: number;
  private readonly blockMs: number;
  private readonly claimIntervalMs: number;
  private readonly claimIdleMs: number;
  private readonly maxDeliveries: number;
  private readonly outageDelayMs: { min: number; max: number };

  constructor(private readonly options: StreamConsumerOptions) {
    this.reader = options.redis.duplicate();
    this.reader.on("error", () => {}); // The command client reports the same outage.
    this.batchSize = options.batchSize ?? 50;
    this.blockMs = options.blockMs ?? 2000;
    this.claimIntervalMs = options.claimIntervalMs ?? 30_000;
    this.claimIdleMs = options.claimIdleMs ?? 60_000;
    this.maxDeliveries = options.maxDeliveries ?? 5;
    this.outageDelayMs = options.outageDelayMs ?? { min: 500, max: 10_000 };
  }

  /** Resolves after the signal aborts and the current message is finished. */
  async run(signal: AbortSignal): Promise<void> {
    this.signal = signal;
    const stopReading = () => this.reader.disconnect();
    signal.addEventListener("abort", stopReading, { once: true });
    if (signal.aborted) {
      stopReading();
    }
    let started = false;
    while (!signal.aborted) {
      try {
        if (!started) {
          await this.createGroups();
          await this.resumeOwnMessages();
          started = true;
        }
        if (Date.now() >= this.nextClaimAt) {
          this.nextClaimAt = Date.now() + this.claimIntervalMs;
          await this.takeOverAbandoned();
        }
        await this.process(await this.readNew());
      } catch (error) {
        if (signal.aborted) break;
        if (error instanceof Error && error.message.includes("NOGROUP")) {
          // Redis lost its data.
          this.options.logger.warn({ group: this.options.group }, "Consumer group is gone, creating it again");
          started = false;
          continue;
        }
        this.options.logger.error({ error: describeError(error) }, "Reading a stream failed");
        await pause(1000, signal);
      }
    }
  }

  /** From the first message, not from now: otherwise messages sent before the first start would never be read. */
  private async createGroups(): Promise<void> {
    for (const stream of this.options.streams) {
      try {
        await this.options.redis.xgroup("CREATE", stream, this.options.group, "0", "MKSTREAM");
      } catch (error) {
        if (!(error instanceof Error) || !error.message.includes("BUSYGROUP")) throw error;
      }
    }
  }

  private read(ids: string[], blockMs?: number): Promise<StreamReply> {
    const { group, consumer, streams } = this.options;
    const args = ["COUNT", this.batchSize, ...(blockMs === undefined ? [] : ["BLOCK", blockMs]), "STREAMS", ...streams, ...ids];
    const client = blockMs === undefined ? this.options.redis : this.reader;
    return client.call("XREADGROUP", "GROUP", group, consumer, ...args) as Promise<StreamReply>;
  }

  private async readNew(): Promise<RawMessage[]> {
    const reply = await this.read(this.options.streams.map(() => ">"), this.blockMs);
    return (reply ?? []).flatMap(([stream, entries]) =>
      entries.map(([id, fields]) => ({ stream, id, fields, deliveries: 1 }))
    );
  }

  /** Finishes what this consumer had read before it was stopped, without waiting for the idle time. */
  private async resumeOwnMessages(): Promise<void> {
    const position = this.options.streams.map(() => "0");
    for (;;) {
      const reply = (await this.read(position)) ?? [];
      const messages: RawMessage[] = [];
      for (const [stream, entries] of reply) {
        if (entries.length === 0) continue;
        position[this.options.streams.indexOf(stream)] = entries[entries.length - 1][0];
        messages.push(...(await this.withDeliveries(stream, entries)));
      }
      if (messages.length === 0 || this.signal.aborted) return;
      await this.process(messages);
    }
  }

  private async takeOverAbandoned(): Promise<void> {
    const { redis, group, consumer, streams, logger } = this.options;
    for (const stream of streams) {
      let cursor = "0-0";
      do {
        const [next, entries, trimmed] = (await redis.call(
          "XAUTOCLAIM", stream, group, consumer, this.claimIdleMs, cursor, "COUNT", this.batchSize
        )) as [string, Array<[string, string[]]>, string[]?];
        if (trimmed?.length) {
          logger.error({ stream, count: trimmed.length }, "Lost messages: the stream was trimmed before they were handled");
        }
        await this.process(await this.withDeliveries(stream, entries));
        cursor = next;
      } while (cursor !== "0-0" && !this.signal.aborted);
      await this.forgetDeadConsumers(stream);
    }
  }

  /** Each new container leaves its predecessor's name behind. Consumers with unfinished messages stay. */
  private async forgetDeadConsumers(stream: string): Promise<void> {
    const { redis, group, consumer } = this.options;
    const rows = (await redis.xinfo("CONSUMERS", stream, group)) as Array<Array<string | number>>;
    for (const row of rows) {
      const info = new Map(row.flatMap((value, i) => (i % 2 === 0 ? [[value, row[i + 1]] as const] : [])));
      const name = info.get("name") as string;
      if (name !== consumer && info.get("pending") === 0 && Number(info.get("idle")) > DEAD_CONSUMER_IDLE_MS) {
        await redis.xgroup("DELCONSUMER", stream, group, name);
      }
    }
  }

  private async withDeliveries(stream: string, entries: Array<[string, string[] | null]>): Promise<RawMessage[]> {
    const { redis, group } = this.options;
    return Promise.all(
      entries.map(async ([id, fields]) => {
        const [pending] = (await redis.xpending(stream, group, id, id, 1)) as Array<[string, string, number, number]>;
        return { stream, id, fields, deliveries: pending?.[3] ?? 1 };
      })
    );
  }

  private async process(raw: RawMessage[]): Promise<void> {
    const groups: Group[] = [];
    const byKey = new Map<string, Group>();
    for (const { stream, id, fields, deliveries } of raw) {
      if (this.signal.aborted) return;
      if (!fields) {
        this.options.logger.error({ stream, id }, "Lost a message: the stream was trimmed before it was handled");
        await this.options.redis.xack(stream, this.options.group, id);
        continue;
      }
      const at = fields.findIndex((name, i) => i % 2 === 0 && name === "payload");
      const text = at === -1 ? "" : fields[at + 1];
      const failed = { stream, id, payload: at === -1 ? JSON.stringify(fields) : text, deliveries };
      let message: StreamMessage;
      try {
        message = { stream, id, payload: JSON.parse(text), deliveries };
      } catch {
        await this.deadLetter({ ...failed, error: "The payload is not valid JSON" });
        continue;
      }
      const key = this.options.batchKey?.(message) ?? null;
      const existing = key === null ? undefined : byKey.get(`${stream} ${key}`);
      if (existing) {
        Object.assign(existing, { message, text });
        existing.ids.push(id);
        if (deliveries > 1) existing.redelivered.push(id);
        continue;
      }
      const group = { message, text, ids: [id], redelivered: deliveries > 1 ? [id] : [] };
      groups.push(group);
      if (key !== null) byKey.set(`${stream} ${key}`, group);
    }
    for (const group of groups) {
      if (this.signal.aborted) return;
      await this.handle(group);
    }
  }

  private attemptsKey(stream: string): string {
    return `attempts:${this.options.group}:${stream}`;
  }

  /**
   * Counts this attempt and returns its number. Stored before the work begins, because a message that
   * stops the process can't be counted afterwards. The count of Redis itself would also blame the
   * messages that were read together with such a one.
   */
  private async countAttempt(stream: string, redelivered: string[]): Promise<number> {
    if (redelivered.length === 0) return 1;
    const transaction = this.options.redis.multi();
    redelivered.forEach((id) => transaction.hincrby(this.attemptsKey(stream), id, 1));
    const results = await transaction.expire(this.attemptsKey(stream), ATTEMPTS_TTL_SECONDS).exec();
    // The first one isn't stored, which saves the call for every message that works at once.
    return 1 + Math.max(...results!.slice(0, redelivered.length).map(([, count]) => Number(count)));
  }

  private async handle({ message, text, ids, redelivered }: Group): Promise<void> {
    const { redis, group, logger, isTransient } = this.options;
    const { stream, id } = message;
    const deliveries = await this.countAttempt(stream, redelivered);
    message.deliveries = deliveries;
    const forget = () => (redelivered.length > 0 ? redis.hdel(this.attemptsKey(stream), ...redelivered) : null);
    if (deliveries > this.maxDeliveries) {
      // Its consumers died before they could report a failure, so handling it again isn't safe.
      await this.deadLetter({ stream, id, payload: text, deliveries: deliveries - 1, error: "Every consumer stopped while handling it" });
      await forget();
      return;
    }
    for (let retries = 0; ; retries++) {
      try {
        await this.options.handle(message);
        await redis.xack(stream, group, ...ids);
        await forget();
        return;
      } catch (error) {
        const reason = describeError(error);
        // Repeated here rather than left for a new delivery, so an outage can't use up the deliveries.
        if (isTransient?.(error) && retries < MAX_TRANSIENT_RETRIES) {
          logger.warn({ stream, id, error: reason }, "A dependency failed, so reading pauses");
          await this.waitForDependency();
          if (this.signal.aborted) return;
          continue;
        }
        if (error instanceof PoisonMessageError || deliveries >= this.maxDeliveries) {
          await this.deadLetter({ stream, id, payload: text, deliveries, error: reason });
          await forget();
          return;
        }
        logger.error({ stream, id, deliveries, error: reason }, "Handling a message failed. It will be tried again");
        return;
      }
    }
  }

  private async waitForDependency(): Promise<void> {
    let delay = this.outageDelayMs.min;
    while (!this.signal.aborted) {
      await pause(delay, this.signal);
      try {
        await this.options.checkDependency?.();
        return;
      } catch {
        delay = Math.min(delay * 2, this.outageDelayMs.max);
      }
    }
  }

  private async deadLetter(message: Omit<FailedMessage, "group">): Promise<void> {
    const { redis, group, logger, onDeadLetter } = this.options;
    await moveToDeadLetters(redis, { ...message, group });
    logger.error({ stream: message.stream, id: message.id, error: message.error }, "Moved a message to the dead letters");
    onDeadLetter?.(message.stream);
  }
}
