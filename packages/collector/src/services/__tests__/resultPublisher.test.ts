import Redis from "ioredis";
import { CHECKS_STREAM_NAME } from "@sentinel/shared";
import { logger } from "../../config/logger";
import { ResultPublisher } from "../resultPublisher";

const redis = new Redis(process.env.REDIS_URL as string);
const result = (n: number) => ({ serviceId: "s", checkedAt: String(n), latencyMs: n, success: true });
const latencies = async () => (await redis.xrange(CHECKS_STREAM_NAME, "-", "+")).map(([, fields]) => JSON.parse(fields[1]).latencyMs);

beforeAll(() => void (logger.level = "silent"));
beforeEach(() => redis.flushdb());
afterEach(() => jest.restoreAllMocks());
afterAll(() => redis.disconnect());

it("keeps results while Redis is down and sends them in order afterwards", async () => {
  const publisher = new ResultPublisher(redis);
  const down = jest.spyOn(redis, "xadd").mockRejectedValue(new Error("Connection is closed."));
  for (let n = 0; n < 5; n++) await publisher.publish(result(n));
  expect(publisher.waiting).toBe(5);
  down.mockRestore();
  await publisher.flush();
  expect(publisher.waiting).toBe(0);
  expect(await latencies()).toEqual([0, 1, 2, 3, 4]);
});

it("keeps the newest 1,000 and counts the others", async () => {
  const publisher = new ResultPublisher(redis);
  const down = jest.spyOn(redis, "xadd").mockRejectedValue(new Error("Connection is closed."));
  for (let n = 0; n < 1010; n++) await publisher.publish(result(n));
  expect([publisher.waiting, publisher.dropped]).toEqual([1000, 10]);
  down.mockRestore();
  await publisher.flush();
  expect((await latencies())[0]).toBe(10);
  expect(await latencies()).toHaveLength(1000);
});

it("parallel calls send nothing twice", async () => {
  const publisher = new ResultPublisher(redis);
  await Promise.all(Array.from({ length: 50 }, (_, n) => publisher.publish(result(n))));
  await publisher.flush();
  expect((await latencies()).sort((a, b) => a - b)).toEqual(Array.from({ length: 50 }, (_, n) => n));
});
