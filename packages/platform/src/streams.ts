import type Redis from "ioredis";

/** About 8 hours of checks for 100 services every 30s. */
export const STREAM_MAX_LENGTH = 100_000;
const DEAD_LETTERS_MAX_LENGTH = 10_000;

export const deadLetterStream = (stream: string) => `dlq:${stream}`;

export async function addToStream(redis: Redis, stream: string, payload: unknown): Promise<void> {
  await redis.xadd(stream, "MAXLEN", "~", STREAM_MAX_LENGTH, "*", "payload", JSON.stringify(payload));
}

export interface DeadLetter {
  id: string;
  /** The text as it was sent, which may not be valid JSON. */
  payload: string;
  error: string;
  deliveries: number;
  originalId: string;
}

export interface FailedMessage {
  stream: string;
  group: string;
  id: string;
  payload: string;
  error: string;
  deliveries: number;
}

/** Runs all commands or none, and reports the first error. ioredis only returns errors, it doesn't throw them. */
async function atomically(transaction: ReturnType<Redis["multi"]>): Promise<unknown[]> {
  const results = await transaction.exec();
  if (!results) {
    throw new Error("The Redis transaction was discarded");
  }
  return results.map(([error, value]) => {
    if (error) throw error;
    return value;
  });
}

/** Moves a message aside. Both steps happen together, so a crash can neither lose nor copy it. */
export async function moveToDeadLetters(redis: Redis, message: FailedMessage): Promise<void> {
  const { stream, group, id, payload, error, deliveries } = message;
  await atomically(
    redis
      .multi()
      .xadd(
        deadLetterStream(stream), "MAXLEN", "~", DEAD_LETTERS_MAX_LENGTH, "*",
        "payload", payload, "error", error, "deliveries", deliveries, "originalId", id
      )
      .xack(stream, group, id)
  );
}

function toRecord(fields: string[]): Record<string, string> {
  const record: Record<string, string> = {};
  for (let i = 0; i < fields.length; i += 2) {
    record[fields[i]] = fields[i + 1];
  }
  return record;
}

/** Oldest first. */
export async function listDeadLetters(redis: Redis, stream: string, count = 100): Promise<DeadLetter[]> {
  const entries = await redis.xrange(deadLetterStream(stream), "-", "+", "COUNT", count);
  return entries.map(([id, fields]) => {
    const { payload = "", error = "", deliveries = "0", originalId = "" } = toRecord(fields);
    return { id, payload, error, deliveries: Number(deliveries), originalId };
  });
}

/** Sends a dead letter through its stream again. Returns false when there is none with this ID. */
export async function replayDeadLetter(redis: Redis, stream: string, id: string): Promise<boolean> {
  const [entry] = await redis.xrange(deadLetterStream(stream), id, id);
  if (!entry) {
    return false;
  }
  await atomically(
    redis
      .multi()
      .xadd(stream, "MAXLEN", "~", STREAM_MAX_LENGTH, "*", "payload", toRecord(entry[1]).payload ?? "")
      .xdel(deadLetterStream(stream), id)
  );
  return true;
}
