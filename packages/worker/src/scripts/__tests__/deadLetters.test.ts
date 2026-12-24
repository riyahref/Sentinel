import { CHECKS_STREAM_NAME, ERRORS_STREAM_NAME } from "@sentinel/shared";
import { listDeadLetters } from "@sentinel/platform";
import { redis } from "../../config/redis";
import { run } from "../deadLetters";

const check = (daysAgo: number) =>
  JSON.stringify({
    serviceId: "8c0ab3a8-4a08-4f0c-9a3e-0d1f6f6a3f11",
    checkedAt: new Date(Date.now() - daysAgo * 86_400_000).toISOString(),
    latencyMs: 5,
    success: true,
  });

async function runCli(...args: string[]) {
  const lines: string[] = [];
  return { code: await run(redis, args, (line) => lines.push(line)), output: lines.join("\n") };
}

const add = (stream: string, payload: string) =>
  redis.xadd(`dlq:${stream}`, "*", "payload", payload, "error", "bug", "deliveries", "5", "originalId", "1-1") as Promise<string>;

beforeEach(() => redis.flushdb());
afterAll(() => redis.disconnect());

it("lists every stream", async () => {
  const id = await add(CHECKS_STREAM_NAME, check(1));
  const { code, output } = await runCli("list");
  expect(code).toBe(0);
  expect(output).toContain(`${CHECKS_STREAM_NAME}: 1`);
  expect(output).toContain(`${id}  deliveries=5  bug`);
  expect(output).toContain(`${ERRORS_STREAM_NAME}: 0`);
});

it("replays one message, or all of them", async () => {
  const id = await add(CHECKS_STREAM_NAME, check(1));
  await add(CHECKS_STREAM_NAME, check(2));
  await add(CHECKS_STREAM_NAME, check(3));
  expect((await runCli("replay", CHECKS_STREAM_NAME, id)).code).toBe(0);
  expect(await redis.xlen(CHECKS_STREAM_NAME)).toBe(1);
  expect((await runCli("replay", CHECKS_STREAM_NAME, "--all")).code).toBe(0);
  expect(await redis.xlen(CHECKS_STREAM_NAME)).toBe(3);
  expect(await listDeadLetters(redis, CHECKS_STREAM_NAME)).toEqual([]);
});

it("refuses checks older than the retention, and invalid ones", async () => {
  await add(CHECKS_STREAM_NAME, check(36));
  await add(CHECKS_STREAM_NAME, "broken");
  await add(CHECKS_STREAM_NAME, check(34));
  const { code, output } = await runCli("replay", CHECKS_STREAM_NAME, "--all");
  expect(code).toBe(1);
  expect(output).toContain("older than 35 days");
  expect(output).toContain("not a valid check");
  expect(await redis.xlen(CHECKS_STREAM_NAME)).toBe(1);
  expect(await listDeadLetters(redis, CHECKS_STREAM_NAME)).toHaveLength(2);
});

it("explains itself on a wrong call and an unknown ID", async () => {
  expect(await runCli("replay", "unknown", "1-1")).toMatchObject({ code: 1, output: expect.stringContaining("Usage") });
  expect(await runCli("replay", CHECKS_STREAM_NAME, "1-1")).toMatchObject({ code: 1, output: "No matching dead letter" });
});
