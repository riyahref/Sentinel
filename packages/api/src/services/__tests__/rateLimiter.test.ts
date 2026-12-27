import { execFileSync } from "child_process";
import crypto from "crypto";
import Redis from "ioredis";
import net from "net";
import { redis } from "../../config/redis";
import { RateLimiter } from "../rateLimiter";

const LIMIT = { name: "test", perMinute: 60, burst: 3 };

let now: number;
beforeEach(() => {
  now = 1_000_000;
});

/** The same rules must hold with Redis and with the fallback. */
describe.each([
  ["Redis", () => redis.duplicate()],
  ["memory, without Redis", () => new Redis({ port: 1, host: "127.0.0.1", lazyConnect: true, enableOfflineQueue: false, retryStrategy: () => null })],
])("limits kept in %s", (_name, connect) => {
  let client: Redis;
  let limiter: RateLimiter;
  beforeEach(async () => {
    client = connect();
    client.on("error", () => undefined);
    if (client.status !== "wait") await client.ping();
    limiter = new RateLimiter(client, () => now);
  });
  afterEach(() => client.disconnect());

  it("allows a burst, then refuses with the time until the next one", async () => {
    const results = [];
    for (let n = 0; n < 4; n++) results.push(await limiter.consume(LIMIT, "a"));
    expect(results).toEqual([0, 0, 0, 1000]);
  });

  it("refills over time, but never beyond the burst", async () => {
    for (let n = 0; n < 3; n++) await limiter.consume(LIMIT, "a");
    now += 1500;
    expect(await limiter.consume(LIMIT, "a")).toBe(0);
    expect(await limiter.consume(LIMIT, "a")).toBe(500);
    now += 3_600_000;
    const results = [];
    for (let n = 0; n < 4; n++) results.push(await limiter.consume(LIMIT, "a"));
    expect(results).toEqual([0, 0, 0, 1000]);
  });

  it("keeps callers and limits apart", async () => {
    for (let n = 0; n < 4; n++) await limiter.consume(LIMIT, "a");
    expect(await limiter.consume(LIMIT, "b")).toBe(0);
    expect(await limiter.consume({ ...LIMIT, name: "other" }, "a")).toBe(0);
  });

  it("counts parallel requests one by one", async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => limiter.consume(LIMIT, "a")));
    expect(results.filter((wait) => wait === 0)).toHaveLength(3);
  });
});

it("doesn't store names of callers, and removes their keys when they are full again", async () => {
  const limiter = new RateLimiter(redis);
  await limiter.consume(LIMIT, "person@sentinel.test");
  const keys = await redis.keys("ratelimit:*");
  expect(keys).toHaveLength(1);
  expect(keys[0]).not.toContain("person");
  const ttl = await redis.pttl(keys[0]);
  expect(ttl).toBeGreaterThan(0);
  expect(ttl).toBeLessThanOrEqual(3000);
});

it("limits the memory it uses without Redis", async () => {
  const offline = new Redis({ port: 1, host: "127.0.0.1", lazyConnect: true, enableOfflineQueue: false, retryStrategy: () => null });
  offline.on("error", () => undefined);
  const limiter = new RateLimiter(offline, () => now, 100);
  for (let n = 0; n < 4; n++) await limiter.consume(LIMIT, "attacker");
  for (let n = 0; n < 500; n++) await limiter.consume(LIMIT, `caller-${n}`);
  expect(limiter.entriesInMemory).toBeLessThanOrEqual(100);
  offline.disconnect();
});

describe("with a Redis that stops", () => {
  const container = `sentinel-disposable-test-limits-${process.pid}-${crypto.randomBytes(3).toString("hex")}`;
  const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8", stdio: "pipe" }).trim();
  afterAll(() => void docker("rm", "-f", "-v", container), 30_000);

  it("answers quickly from memory while it hangs or is gone, and returns to it by itself", async () => {
    const port = await new Promise<number>((resolve) => {
      const server = net.createServer().listen(0, "127.0.0.1", () => {
        const found = (server.address() as net.AddressInfo).port;
        server.close(() => resolve(found));
      });
    });
    docker("run", "-d", "--name", container, "--label", "dev.sentinel.disposable=true", "-p", `127.0.0.1:${port}:6379`, "redis:7-alpine");
    const client = RateLimiter.connect(`redis://127.0.0.1:${port}`);
    const limiter = new RateLimiter(client);
    const stored = async () => (await client.keys("ratelimit:*").catch(() => [])).length > 0;
    const useUntilStored = async () => {
      const deadline = Date.now() + 20_000;
      while (!(await stored())) {
        if (Date.now() > deadline) throw new Error("The limiter never used Redis");
        await limiter.consume(LIMIT, "someone");
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    };
    const exhaust = async (caller: string) => {
      const startedAt = Date.now();
      const results = [];
      for (let n = 0; n < 5; n++) results.push(await limiter.consume(LIMIT, caller));
      return { refused: results.some((wait) => wait > 0), elapsed: Date.now() - startedAt };
    };
    await useUntilStored();

    docker("pause", container);
    const hanging = await exhaust("during-pause");
    expect(hanging.refused).toBe(true);
    expect(hanging.elapsed).toBeLessThan(1500);
    docker("unpause", container);

    docker("stop", "-t", "1", container);
    const gone = await exhaust("during-stop");
    expect(gone.refused).toBe(true);
    expect(gone.elapsed).toBeLessThan(1500);

    docker("start", container);
    await useUntilStored();
    client.disconnect();
  }, 60_000);
});
