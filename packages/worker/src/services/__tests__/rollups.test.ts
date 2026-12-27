import path from "path";
import { CheckResultInput } from "@sentinel/shared";
import { LATENCY_BOUNDS_MS } from "@sentinel/platform";
import { runMigrations } from "../../../../api/src/db/migrate";
import { pool } from "../../config/db";
import { logger } from "../../config/logger";
import { redis } from "../../config/redis";
import { ingestCheck } from "../ingestionService";
import { deleteOldRows } from "../retention";
import { backfillRollups, finishDays } from "../rollups";

const MINUTE = 60_000;
const DAY = 86_400_000;
const BUCKET = 5 * MINUTE;
const never = new AbortController().signal;
const midnight = () => Math.floor(Date.now() / DAY) * DAY;
let serviceId: string;
// Thousands of short transactions, which take seconds on a busy machine.
jest.setTimeout(30_000);

beforeAll(async () => {
  logger.level = "silent";
  redis.disconnect();
  await runMigrations(pool, path.resolve(__dirname, "../../../../api/src/db/migrations"));
});
beforeEach(async () => {
  await pool.query("TRUNCATE services CASCADE");
  serviceId = (
    await pool.query("INSERT INTO services (name, url, check_interval_seconds, created_at) VALUES ('s', 'http://localhost/', 30, now() - interval '40 days') RETURNING id")
  ).rows[0].id;
});
afterAll(() => pool.end());

const check = (at: number, change: Partial<CheckResultInput> = {}): CheckResultInput => ({
  serviceId, checkedAt: new Date(at).toISOString(), latencyMs: 40, success: true, ...change,
});
/** Also on both sides of every slot. */
const randomLatency = () => (Math.random() < 0.5 ? LATENCY_BOUNDS_MS[Math.floor(Math.random() * 17)] + Math.floor(Math.random() * 2) : Math.floor(Math.random() * 35_000));
const shuffled = <T>(list: T[]) => list.map((value) => [Math.random(), value] as const).sort(([a], [b]) => a - b).map(([, value]) => value);

/** What an older worker does. */
const storeWithoutRollup = (at: number, success = true) =>
  pool.query("INSERT INTO checks (service_id, checked_at, latency_ms, success) VALUES ($1, $2, 40, $3)", [serviceId, new Date(at), success]);

/** Counted here from the stored checks, without the SQL under test. */
async function expected(width: number) {
  const { rows } = await pool.query("SELECT checked_at, latency_ms, success FROM checks WHERE service_id = $1", [serviceId]);
  const buckets = new Map<number, { total: number; ok: number; latency_hist: number[]; latency_max_ms: number }>();
  for (const { checked_at, latency_ms, success } of rows) {
    const at = Math.floor(checked_at.getTime() / width) * width;
    const row = buckets.get(at) ?? { total: 0, ok: 0, latency_hist: Array(18).fill(0), latency_max_ms: 0 };
    buckets.set(at, row);
    row.total++;
    if (success) row.ok++;
    row.latency_hist[LATENCY_BOUNDS_MS.filter((bound) => latency_ms > bound).length]++;
    row.latency_max_ms = Math.max(row.latency_max_ms, latency_ms);
  }
  return [...buckets].sort(([a], [b]) => a - b).map(([at, row]) => ({ bucket: new Date(at), ...row }));
}
const stored = async (table: "5m" | "1d", filter = "true") =>
  (await pool.query(`SELECT bucket, total, ok, latency_hist, latency_max_ms FROM check_rollups_${table} WHERE service_id = $1 AND ${filter} ORDER BY bucket`, [serviceId])).rows;
const covered = async (table: "5m" | "1d") =>
  (await pool.query(`SELECT covered_seconds AS n FROM check_rollups_${table} WHERE service_id = $1 AND total > 0 ORDER BY bucket`, [serviceId])).rows.map(({ n }) => n);

async function expectEqual() {
  expect(await stored("5m")).toEqual(await expected(BUCKET));
  expect(await stored("1d", "total > 0")).toEqual((await expected(DAY)).filter(({ bucket }) => bucket.getTime() < midnight()));
}

it("equals the raw checks for random, repeated, shuffled and parallel deliveries", async () => {
  const starts = [midnight() - 3 * DAY, midnight() - DAY, midnight() - 2 * BUCKET, Date.now() - 10 * MINUTE];
  const checks = Array.from({ length: 300 }, (_, n) =>
    // On the edges of buckets and days, and a millisecond beside them.
    check(starts[n % 4] + Math.floor(Math.random() * 6) * BUCKET / 2 + Math.floor(Math.random() * 3) - 1 - (n % 4 === 3 ? 10 * MINUTE : 0), {
      success: Math.random() < 0.7, latencyMs: randomLatency(),
    })
  );
  const deliveries = shuffled([...checks, ...checks.slice(0, 150)]);
  await Promise.all([0, 1, 2, 3].map(async (n) => {
    for (const one of deliveries.filter((_, index) => index % 4 === n)) await ingestCheck(one);
  }));
  expect(await stored("5m")).toEqual(await expected(BUCKET));
  await finishDays(never);
  await expectEqual();
  // Late ones reach the finished days as well.
  for (const one of checks.slice(0, 40)) await ingestCheck({ ...one, checkedAt: new Date(Date.parse(one.checkedAt) + 7).toISOString() });
  await expectEqual();
}, 60_000);

it("rolls back with the check, so a failure leaves nothing", async () => {
  await pool.query("ALTER TABLE check_rollups_5m ADD CONSTRAINT broken CHECK (total < 2)");
  try {
    await ingestCheck(check(midnight() - DAY));
    await expect(ingestCheck(check(midnight() - DAY + 1))).rejects.toThrow("broken");
    expect((await pool.query("SELECT 1 FROM checks")).rowCount).toBe(1);
  } finally {
    await pool.query("ALTER TABLE check_rollups_5m DROP CONSTRAINT broken");
  }
  await ingestCheck(check(midnight() - DAY + 1));
  await expectEqualTo5m();
});
const expectEqualTo5m = async () => expect(await stored("5m")).toEqual(await expected(BUCKET));

it("the backfill fills everything, and changes nothing the second time", async () => {
  for (let n = 0; n < 200; n++) await storeWithoutRollup(Date.now() - Math.floor(Math.random() * 33 * DAY), n % 3 > 0);
  expect((await backfillRollups()).changed).toBeGreaterThan(100);
  await expectEqual();
  expect((await backfillRollups()).changed).toBe(0);
  await expectEqual();
});

it("the backfill is right during live traffic, also when two run", async () => {
  const day = midnight() - DAY;
  for (let n = 0; n < 150; n++) await storeWithoutRollup(day + n * 7 * MINUTE);
  let sent = 0;
  let running = true;
  const traffic = [0, 1, 2].map(async (n) => {
    while (running) await ingestCheck(check((sent % 2 ? day : Date.now() - 20 * MINUTE) + sent++ * 1000 + n, { success: sent % 4 > 0, latencyMs: randomLatency() }));
  });
  await Promise.all([backfillRollups(), backfillRollups()]);
  await backfillRollups();
  running = false;
  await Promise.all(traffic);
  expect(sent).toBeGreaterThan(20);
  await expectEqual();
});

it("keeps the interval that was in force when a check ran", async () => {
  const day = midnight() - DAY;
  await ingestCheck(check(day));
  await pool.query("UPDATE services SET check_interval_seconds = 300");
  await ingestCheck(check(day + BUCKET));
  await storeWithoutRollup(day + 2 * BUCKET);
  await finishDays(never);
  await backfillRollups();
  expect(await covered("5m")).toEqual([30, 300, 300]);
  expect(await covered("1d")).toEqual([630]);
});

it("fills the gap of an older version, and corrects the day in which it took over", async () => {
  await ingestCheck(check(midnight() - 5 * DAY));
  await finishDays(never);
  // As if the service had only finished days until then. The older version stores the rest of that day, and three more.
  await pool.query("DELETE FROM check_rollups_1d WHERE bucket > $1", [new Date(midnight() - 5 * DAY)]);
  for (const ago of [5, 4, 3, 2, 1]) await storeWithoutRollup(midnight() - ago * DAY + 3 * MINUTE, false);
  await finishDays(never);
  await expectEqual();
  expect((await stored("1d")).length).toBe(34);
});

it("marks days without checks as finished, but never today", async () => {
  await pool.query("UPDATE services SET created_at = now()");
  await ingestCheck(check(Date.now()));
  await finishDays(never);
  expect((await stored("1d")).map(({ bucket, total }) => [bucket.getTime(), total])).toEqual(Array.from({ length: 34 }, (_, n) => [midnight() - (34 - n) * DAY, 0]));
});

it("stops when asked to, and continues later", async () => {
  await finishDays(AbortSignal.abort());
  expect(await stored("1d")).toEqual([]);
  await finishDays(never);
  expect((await stored("1d")).length).toBeGreaterThan(30);
});

it("deletes checks and 5-minute rows after 35 days, daily rows after 400, and never counts a partly deleted day again", async () => {
  const old = midnight() - 35 * DAY;
  await pool.query(
    `INSERT INTO check_rollups_5m SELECT $1, t, 3, 2, 90, array_fill(1, ARRAY[18]), 9 FROM unnest($2::timestamptz[]) t`,
    [serviceId, [new Date(old - DAY), new Date(old + 23 * 3_600_000 + 55 * MINUTE)]]
  );
  await pool.query(
    `INSERT INTO check_rollups_1d SELECT $1, t, 3, 2, 90, array_fill(1, ARRAY[18]), 9 FROM unnest($2::timestamptz[]) t`,
    [serviceId, [401, 399, 35].map((ago) => new Date(midnight() - ago * DAY))]
  );
  await storeWithoutRollup(old - DAY);
  await deleteOldRows(never, 10);
  await backfillRollups();
  expect((await pool.query("SELECT 1 FROM checks")).rowCount).toBe(0);
  expect((await stored("1d", "total > 0")).map(({ bucket }) => (midnight() - bucket.getTime()) / DAY)).toEqual([399, 35]);
  expect((await stored("5m")).length).toBe(Date.now() - DAY * 35 > old + 23 * 3_600_000 + 55 * MINUTE ? 0 : 1);
});

it("goes with its service", async () => {
  await ingestCheck(check(midnight() - DAY));
  await finishDays(never);
  await pool.query("DELETE FROM services");
  expect([await stored("5m"), await stored("1d")]).toEqual([[], []]);
});
