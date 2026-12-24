import Redis from "ioredis";
import pino from "pino";
import {
  PoisonMessageError, StreamConsumer, StreamConsumerOptions, StreamMessage, addToStream, listDeadLetters, replayDeadLetter,
} from "..";

const STREAM = "test:stream";
const GROUP = "test-group";
const redis = new Redis(process.env.REDIS_URL as string);

let stop: AbortController;
let running: Promise<void>[];
let handled: StreamMessage[];

beforeEach(async () => {
  await redis.flushdb();
  stop = new AbortController();
  running = [];
  handled = [];
});

afterEach(async () => {
  stop.abort();
  await Promise.all(running);
});

afterAll(() => redis.disconnect());

function start(options: Partial<StreamConsumerOptions> = {}): void {
  const consumer = new StreamConsumer({
    redis,
    group: GROUP,
    consumer: "alive",
    streams: [STREAM],
    handle: async (message) => void handled.push(message),
    logger: pino({ level: "silent" }),
    blockMs: 20,
    claimIntervalMs: 20,
    claimIdleMs: 100,
    outageDelayMs: { min: 20, max: 40 },
    ...options,
  });
  running.push(consumer.run(stop.signal));
}

async function until(condition: () => boolean | Promise<boolean>, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for the condition");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 300));
const payloads = () => handled.map((message) => message.payload);
const pending = async () => ((await redis.xpending(STREAM, GROUP)) as [number])[0];
const send = (payload: unknown) => addToStream(redis, STREAM, payload);

/** Reads like a process that then dies. */
async function readAndDie(consumer: string): Promise<void> {
  await redis.xgroup("CREATE", STREAM, GROUP, "0", "MKSTREAM").catch(() => {});
  await redis.xreadgroup("GROUP", GROUP, consumer, "COUNT", 100, "STREAMS", STREAM, ">");
}

it("reads messages sent before its first start, and acknowledges them", async () => {
  await send({ n: 1 });
  start();
  await until(() => handled.length === 1);
  await until(async () => (await pending()) === 0);
  expect(handled[0]).toMatchObject({ stream: STREAM, payload: { n: 1 }, deliveries: 1 });
});

it("E7: takes over what a dead consumer had read", async () => {
  await send({ n: 1 });
  await readAndDie("dead");
  start();
  await until(() => handled.length === 1);
  await until(async () => (await pending()) === 0);
  expect(handled[0].deliveries).toBe(2);
});

it("leaves messages alone that another consumer has only just read", async () => {
  await send({ n: 1 });
  await readAndDie("busy");
  start({ claimIdleMs: 60_000 });
  await settle();
  expect(handled).toEqual([]);
});

it("continues with its own messages at once after a restart", async () => {
  for (let n = 0; n < 5; n++) await send({ n });
  await readAndDie("alive");
  start({ claimIdleMs: 60_000, batchSize: 2 });
  await until(() => handled.length === 5);
  expect(payloads()).toEqual([0, 1, 2, 3, 4].map((n) => ({ n })));
  await until(async () => (await pending()) === 0);
});

it("moves poison messages aside at once, and handles the ones after them", async () => {
  await redis.xadd(STREAM, "*", "payload", "{not json");
  await redis.xadd(STREAM, "*", "other", "field");
  await send({ poison: true });
  await send({ n: 1 });
  start({
    handle: async (message) => {
      if ((message.payload as { poison?: boolean }).poison) throw new PoisonMessageError("unknown service");
      handled.push(message);
    },
  });
  await until(() => handled.length === 1);
  await until(async () => (await pending()) === 0);
  expect(await listDeadLetters(redis, STREAM)).toEqual([
    expect.objectContaining({ payload: "{not json", error: "The payload is not valid JSON", deliveries: 1 }),
    expect.objectContaining({ payload: '["other","field"]', error: "The payload is not valid JSON" }),
    expect.objectContaining({ payload: '{"poison":true}', error: "unknown service", deliveries: 1 }),
  ]);
});

it("gives up on a message after 5 failed deliveries, while others go on", async () => {
  let attempts = 0;
  await send({ bad: true });
  start({
    handle: async (message) => {
      if ((message.payload as { bad?: boolean }).bad) {
        attempts++;
        throw new Error("bug");
      }
      handled.push(message);
    },
  });
  await send({ n: 1 });
  await until(() => handled.length === 1);
  await until(async () => (await listDeadLetters(redis, STREAM)).length === 1);
  expect(attempts).toBe(5);
  expect((await listDeadLetters(redis, STREAM))[0]).toMatchObject({ error: "bug", deliveries: 5 });
  expect(await pending()).toBe(0);
});

/** Starts a consumer whose process stops in the middle of the first message it handles. */
async function handleAndDie(consumer: string): Promise<void> {
  const died = new AbortController();
  let began!: () => void;
  const begun = new Promise<void>((resolve) => (began = resolve));
  const process = new StreamConsumer({
    redis, group: GROUP, consumer, streams: [STREAM], logger: pino({ level: "silent" }), blockMs: 20, claimIdleMs: 0, claimIntervalMs: 20,
    handle: () => {
      began();
      return new Promise(() => {});
    },
  });
  void process.run(died.signal);
  await begun;
  died.abort();
}

it("doesn't handle a message again that stopped 5 consumers", async () => {
  await send({ n: 1 });
  for (let n = 0; n < 5; n++) await handleAndDie(`dead-${n}`);
  start({ claimIdleMs: 0 });
  await until(async () => (await listDeadLetters(redis, STREAM)).length === 1);
  expect(handled).toEqual([]);
  expect((await listDeadLetters(redis, STREAM))[0]).toMatchObject({ error: "Every consumer stopped while handling it", deliveries: 5 });
  expect(await pending()).toBe(0);
});

it("doesn't blame messages that were only read together with the one that stopped the consumers", async () => {
  for (let n = 1; n <= 10; n++) await send({ n });
  for (let n = 0; n < 5; n++) await handleAndDie("restarted");
  start({ consumer: "restarted" });
  await until(() => handled.length === 9);
  await settle();
  expect(payloads()).toEqual(Array.from({ length: 9 }, (_, n) => ({ n: n + 2 })));
  expect((await listDeadLetters(redis, STREAM)).map(({ payload }) => payload)).toEqual(['{"n":1}']);
  expect(await pending()).toBe(0);
  // Nothing stays behind for messages that are finished.
  expect(await redis.keys("attempts:*")).toEqual([]);
});

it("pauses during an outage without using up deliveries, then continues", async () => {
  let down = true;
  let attempts = 0;
  for (let n = 0; n < 3; n++) await send({ n });
  start({
    claimIdleMs: 60_000,
    isTransient: (error) => (error as Error).message === "down",
    checkDependency: async () => {
      if (down) throw new Error("down");
    },
    handle: async (message) => {
      attempts++;
      if (down) throw new Error("down");
      handled.push(message);
    },
  });
  await settle();
  expect(attempts).toBe(1);
  down = false;
  await until(() => handled.length === 3);
  expect(handled.map((message) => message.deliveries)).toEqual([1, 1, 1]);
  expect(await listDeadLetters(redis, STREAM)).toEqual([]);
});

it("doesn't repeat forever when the dependency answers but the work keeps failing", async () => {
  await send({ n: 1 });
  let attempts = 0;
  start({
    claimIdleMs: 60_000,
    isTransient: () => true,
    handle: async () => {
      attempts++;
      throw new Error("timeout");
    },
  });
  await until(() => attempts === 6);
  await settle();
  expect(attempts).toBe(6);
  expect(await pending()).toBe(1);
});

it("handles messages with the same key once per read", async () => {
  for (const service of ["a", "b", "a", "a"]) await send({ service });
  start({ batchKey: (message) => (message.payload as { service: string }).service });
  await until(async () => handled.length > 0 && (await pending()) === 0);
  expect(payloads()).toEqual([{ service: "a" }, { service: "b" }]);
});

it("creates its group again when Redis has lost its data", async () => {
  start();
  await until(async () => (await redis.exists(STREAM)) === 1);
  await redis.flushdb();
  await send({ n: 1 });
  await until(() => handled.length === 1);
});

it("sends a dead letter through the stream again", async () => {
  await redis.xadd(STREAM, "*", "payload", "broken");
  start();
  await until(async () => (await listDeadLetters(redis, STREAM)).length === 1);
  const [{ id }] = await listDeadLetters(redis, STREAM);
  expect(await replayDeadLetter(redis, STREAM, id)).toBe(true);
  expect(await replayDeadLetter(redis, STREAM, id)).toBe(false);
  // It is still broken, so it comes back as a new dead letter.
  await until(async () => (await listDeadLetters(redis, STREAM)).some((letter) => letter.id !== id));
  expect(await listDeadLetters(redis, STREAM)).toHaveLength(1);
});
