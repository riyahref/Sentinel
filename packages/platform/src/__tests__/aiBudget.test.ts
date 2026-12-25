import path from "path";
import { randomUUID } from "crypto";
import { Pool } from "pg";
import { runMigrations } from "../../../api/src/db/migrate";
import { AiLimits, hasRoomForRun, readAiLimits, reserveRequest, settleRequest, usedByRun } from "..";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const LIMITS: AiLimits = { requestsPerMinute: 10, tokensPerMinute: 8000, requestsPerDay: 100, tokensPerDay: 200_000 };

beforeAll(() => runMigrations(pool, path.resolve(__dirname, "../../../api/src/db/migrations")));
beforeEach(() => pool.query("TRUNCATE ai_spend"));
afterAll(() => pool.end());

const reserve = (tokens = 1000, limits: Partial<AiLimits> = {}, run: string = randomUUID()) => reserveRequest(pool, run, tokens, { ...LIMITS, ...limits });
async function reserved(tokens = 1000, run: string = randomUUID(), limits: Partial<AiLimits> = {}): Promise<string> {
  const result = await reserve(tokens, limits, run);
  if (result.status !== "reserved") throw new Error(JSON.stringify(result));
  return result.id;
}
const makeOlder = (seconds: number) =>
  pool.query("UPDATE ai_spend SET reserved_at = reserved_at - $1 * interval '1 second', settled_at = settled_at - $1 * interval '1 second', blocked_until = blocked_until - $1 * interval '1 second'", [seconds]);

it("reads the limits, with those of the free plan as defaults", () => {
  expect(readAiLimits({})).toEqual(LIMITS);
  expect(readAiLimits({ AI_REQUESTS_PER_DAY: "0", AI_TOKENS_PER_DAY: "" })).toEqual({ ...LIMITS, requestsPerDay: 0 });
  expect(() => readAiLimits({ AI_TOKENS_PER_MINUTE: "many" })).toThrow("AI_TOKENS_PER_MINUTE");
  expect(() => readAiLimits({ AI_TOKENS_PER_MINUTE: "-1" })).toThrow("AI_TOKENS_PER_MINUTE");
});

it("20 workers at once can't exceed the requests or tokens of a minute", async () => {
  const byRequests = await Promise.all(Array.from({ length: 20 }, () => reserve(10, { requestsPerMinute: 7 })));
  expect(byRequests.filter(({ status }) => status === "reserved")).toHaveLength(7);
  await pool.query("TRUNCATE ai_spend");
  const byTokens = await Promise.all(Array.from({ length: 20 }, () => reserve(3000)));
  expect(byTokens.filter(({ status }) => status === "reserved")).toHaveLength(2);
});

it("says how long to wait, and has room again after a minute", async () => {
  await settleRequest(pool, await reserved(5000), 5000);
  await makeOlder(40);
  const waiting = await reserve(5000);
  expect(waiting).toMatchObject({ status: "wait" });
  expect((waiting as { waitMs: number }).waitMs).toBeGreaterThan(15_000);
  expect((waiting as { waitMs: number }).waitMs).toBeLessThanOrEqual(20_100);
  await makeOlder(21);
  expect(await reserve(5000)).toMatchObject({ status: "reserved" });
});

it("counts what a request really used once it is settled", async () => {
  const id = await reserved(7000);
  expect((await reserve(5000)).status).toBe("wait");
  await settleRequest(pool, id, 1500);
  expect((await reserve(5000)).status).toBe("reserved");
});

it("counts a request whose process died with everything it had reserved", async () => {
  await reserved(7000);
  await makeOlder(90);
  expect((await reserve(5000)).status).toBe("wait");
  await makeOlder(40);
  expect((await reserve(5000)).status).toBe("reserved");
  expect((await reserve(1000, { tokensPerDay: 12_500 })).status).toBe("refused");
});

it("holds a Retry-After for everybody, also after a restart", async () => {
  await settleRequest(pool, await reserved(), 0, 90_000);
  const waiting = await reserve();
  expect((waiting as { waitMs: number }).waitMs).toBeGreaterThan(85_000);
  await makeOlder(91);
  expect((await reserve()).status).toBe("reserved");
});

it("refuses above the limits of a day, of any 24 hours", async () => {
  await settleRequest(pool, await reserved(5000), 5000);
  await makeOlder(23 * 3600);
  expect(await reserve(5000, { tokensPerDay: 9000 })).toEqual({ status: "refused", limit: "day" });
  expect(await reserve(10, { requestsPerDay: 1 })).toEqual({ status: "refused", limit: "day" });
  await makeOlder(3601);
  expect((await reserve(5000, { tokensPerDay: 9000 })).status).toBe("reserved");
});

it("refuses a fifth request, and more than 20,000 tokens, of one run", async () => {
  const run = randomUUID();
  const wide = { requestsPerMinute: 1000, tokensPerMinute: 100_000 };
  for (let n = 0; n < 4; n++) await settleRequest(pool, await reserved(1000, run, wide), 1000);
  expect(await reserve(10, wide, run)).toEqual({ status: "refused", limit: "run" });
  expect(await usedByRun(pool, run)).toEqual({ requests: 4, tokens: 4000 });
  const large = randomUUID();
  await settleRequest(pool, await reserved(15_000, large, wide), 15_000);
  expect(await reserve(5001, wide, large)).toEqual({ status: "refused", limit: "run" });
  expect((await reserve(5000, wide, large)).status).toBe("reserved");
});

it("refuses a request that could never fit into a minute", async () => {
  expect(await reserve(8001)).toEqual({ status: "refused", limit: "too_large" });
  expect(await reserve(10, { requestsPerMinute: 0 })).toEqual({ status: "refused", limit: "too_large" });
});

it("only starts a run when a whole one still fits into the day", async () => {
  expect(await hasRoomForRun(pool, LIMITS)).toBe(true);
  expect(await hasRoomForRun(pool, { ...LIMITS, requestsPerDay: 3 })).toBe(false);
  expect(await hasRoomForRun(pool, { ...LIMITS, tokensPerDay: 19_999 })).toBe(false);
  await settleRequest(pool, await reserved(1000), 1000);
  expect(await hasRoomForRun(pool, { ...LIMITS, tokensPerDay: 20_999 })).toBe(false);
  expect(await hasRoomForRun(pool, { ...LIMITS, tokensPerDay: 21_000 })).toBe(true);
});
