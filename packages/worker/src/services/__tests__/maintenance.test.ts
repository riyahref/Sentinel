import path from "path";
import { createDatabasePool } from "@sentinel/platform";
import { runMigrations } from "../../../../api/src/db/migrate";
import { pool } from "../../config/db";
import { logger } from "../../config/logger";
import { redis } from "../../config/redis";
import { run as exportRows } from "../../scripts/exportHistory";
import { evaluateErrorRules, runMaintenance } from "../maintenance";
import { deleteOldRows } from "../retention";
import { repairServices } from "../repair";

let serviceId: string;

beforeAll(async () => {
  logger.level = "silent";
  await runMigrations(pool, path.resolve(__dirname, "../../../../api/src/db/migrations"));
});
beforeEach(async () => {
  await pool.query("TRUNCATE services, users, jobs, audit_log CASCADE");
  await redis.flushdb();
  serviceId = (await pool.query("INSERT INTO services (name, url) VALUES ('s', 'http://localhost/') RETURNING id")).rows[0].id;
});
afterAll(async () => {
  redis.disconnect();
  await pool.end();
});

const count = async (table: string) => (await pool.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(condition: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error("Timed out");
    await sleep(20);
  }
}

describe("Error rules without their trigger", () => {
  const addRule = () =>
    pool.query(`INSERT INTO alert_rules (service_id, type, config) VALUES ($1, 'error_rate_threshold', '{"maxErrors": 2, "windowSeconds": 60}')`, [serviceId]);
  const addErrors = (ago = "0 seconds") =>
    pool.query("INSERT INTO error_events (service_id, message, occurred_at) SELECT $1, 'x', now() - $2::interval FROM generate_series(1, 3)", [serviceId, ago]);

  it("still open an incident, and resolve it once the errors stop", async () => {
    await addRule();
    await addErrors();
    await evaluateErrorRules();
    await evaluateErrorRules();
    expect(await count("incidents WHERE resolved_at IS NULL")).toBe(1);
    await pool.query("UPDATE error_events SET occurred_at = now() - interval '10 minutes'");
    await pool.query("UPDATE incidents SET last_evaluated_check_at = now() - interval '1 minute'");
    await evaluateErrorRules();
    expect(await count("incidents WHERE resolved_at IS NOT NULL")).toBe(1);
  });

  it("ignore errors dated in the future, which older versions stored", async () => {
    await addRule();
    await addErrors("-1 year");
    await evaluateErrorRules();
    expect(await count("incidents")).toBe(0);
    // An incident that such errors kept open ends.
    await addErrors();
    await evaluateErrorRules();
    expect(await count("incidents WHERE resolved_at IS NULL")).toBe(1);
    await pool.query("DELETE FROM error_events WHERE occurred_at <= now()");
    await pool.query("UPDATE incidents SET last_evaluated_check_at = now() - interval '1 minute'");
    await evaluateErrorRules();
    expect(await count("incidents WHERE resolved_at IS NOT NULL")).toBe(1);
  });

  it("still count at once when the sender's clock is a little fast", async () => {
    await addRule();
    await addErrors("-3 minutes");
    await evaluateErrorRules();
    expect(await count("incidents WHERE resolved_at IS NULL")).toBe(1);
  });

  it("leave other services alone", async () => {
    await addErrors();
    await pool.query("INSERT INTO alert_rules (service_id, type, config, enabled) VALUES ($1, 'error_rate_threshold', '{\"maxErrors\": 2}', false)", [serviceId]);
    await evaluateErrorRules();
    expect(await count("incidents")).toBe(0);
  });
});

describe("Retention", () => {
  const addCheck = (days: number) =>
    pool.query("INSERT INTO checks (service_id, checked_at, latency_ms, success) VALUES ($1, now() - $2 * interval '1 day', 1, true)", [serviceId, days]);

  it("deletes each kind of row after its own time, in batches", async () => {
    await pool.query(
      "INSERT INTO checks (service_id, checked_at, latency_ms, success) SELECT $1, now() - interval '36 days' - n * interval '1 second', 1, true FROM generate_series(1, 25) n",
      [serviceId]
    );
    await addCheck(34.9);
    await addCheck(0);
    await pool.query("INSERT INTO error_events (service_id, message, occurred_at) SELECT $1, d::text, now() - d * interval '1 day' FROM unnest(ARRAY[31, 29]) d", [serviceId]);
    await pool.query(
      `INSERT INTO jobs (queue, payload, status, finished_at) VALUES
       ('q', '{"n":1}', 'done', now() - interval '8 days'), ('q', '{"n":2}', 'done', now() - interval '6 days'),
       ('q', '{"n":3}', 'dead', now() - interval '8 days'), ('q', '{"n":4}', 'dead', now() - interval '31 days'),
       ('q', '{"n":5}', 'queued', NULL)`
    );
    await pool.query(
      `WITH u AS (INSERT INTO users (email, password_hash) VALUES ('a@b.test', 'x') RETURNING id)
       INSERT INTO sessions (user_id, family_id, token_hash, expires_at)
       SELECT id, gen_random_uuid(), d::text, now() - d * interval '1 day' FROM u, unnest(ARRAY[8, 6, -1]) d`
    );
    await deleteOldRows(new AbortController().signal, 10);
    expect(await count("checks")).toBe(2);
    expect((await pool.query("SELECT message FROM error_events")).rows).toEqual([{ message: "29" }]);
    expect((await pool.query("SELECT payload->>'n' AS n FROM jobs ORDER BY 1")).rows.map(({ n }) => n)).toEqual(["2", "3", "5"]);
    expect(await count("sessions")).toBe(2);
  });

  it("keeps incidents, their timeline and the audit log", async () => {
    await pool.query(
      `WITH r AS (INSERT INTO alert_rules (service_id, type) VALUES ($1, 'consecutive_failures') RETURNING id),
            i AS (INSERT INTO incidents (service_id, rule_id, summary, opened_at, resolved_at) SELECT $1, id, 'x', now() - interval '2 years', now() - interval '2 years' FROM r RETURNING id)
       INSERT INTO incident_events (incident_id, type, actor_type, at) SELECT id, 'opened', 'system', now() - interval '2 years' FROM i`,
      [serviceId]
    );
    await pool.query("INSERT INTO audit_log (at, actor_type, action, target_type, target_id) VALUES (now() - interval '2 years', 'system', 'x', 'x', 'x')");
    await deleteOldRows(new AbortController().signal);
    expect([await count("incidents"), await count("incident_events"), await count("audit_log")]).toEqual([1, 1, 1]);
  });
});

describe("Repair", () => {
  it("adds the schedule and key that the previous release didn't write", async () => {
    await pool.query("UPDATE services SET api_key_hash = 'hash'");
    await repairServices();
    await repairServices();
    expect((await pool.query("SELECT next_check_at <= now() AS due FROM check_schedules")).rows).toEqual([{ due: true }]);
    expect((await pool.query("SELECT name, key_hash, scopes, revoked_at FROM service_api_keys")).rows).toEqual([
      { name: "default", key_hash: "hash", scopes: ["errors:write"], revoked_at: null },
    ]);
  });

  it("never brings a revoked key back", async () => {
    await pool.query("UPDATE services SET api_key_hash = 'hash'");
    await pool.query("INSERT INTO service_api_keys (service_id, name, key_hash, scopes, revoked_at) VALUES ($1, 'default', 'hash', '{errors:write}', now())", [serviceId]);
    await repairServices();
    expect(await count("service_api_keys WHERE revoked_at IS NULL")).toBe(0);
  });
});

describe("The loop", () => {
  it("runs in one worker only, and moves on when that one dies", async () => {
    const pools = [1, 2, 3].map(() => createDatabasePool(process.env.DATABASE_URL as string, logger, { max: 2 }));
    const stops = pools.map(() => new AbortController());
    const ran: number[] = [];
    const loops = pools.map((own, n) =>
      runMaintenance(stops[n].signal, {
        pool: own, tickMs: 10, standbyMs: 50,
        tasks: [{ name: "note", everyMs: 10, run: async () => void ran.push(n) }],
      })
    );
    await until(() => ran.length >= 10);
    const [leader] = ran;
    expect(new Set(ran)).toEqual(new Set([leader]));

    // As if its process was gone: Postgres ends the connection, and with it the lock.
    stops[leader].abort();
    await loops[leader];
    ran.length = 0;
    await until(() => ran.length >= 10);
    expect(new Set(ran).size).toBe(1);
    expect(ran[0]).not.toBe(leader);

    stops.forEach((stop) => stop.abort());
    await Promise.all(loops);
    await Promise.all(pools.map((own) => own.end()));
  });

  it("a lost connection ends the leadership, and it is taken up again", async () => {
    const own = createDatabasePool(process.env.DATABASE_URL as string, logger, { max: 2, application_name: "maintenance-test" });
    const stop = new AbortController();
    let leaderships = 0;
    let ran = 0;
    const loop = runMaintenance(stop.signal, {
      pool: own, tickMs: 10, standbyMs: 20, onLeader: async () => void leaderships++,
      tasks: [{ name: "note", everyMs: 10, run: async () => void ran++ }],
    });
    await until(() => ran > 3);
    await pool.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = 'maintenance-test'");
    await until(() => leaderships === 2);
    ran = 0;
    await until(() => ran > 3);
    stop.abort();
    await loop;
    await own.end();
  });

  it("a slow or failing task doesn't hold up the others, and never runs twice at once", async () => {
    const stop = new AbortController();
    let slow = 0;
    let quick = 0;
    const loop = runMaintenance(stop.signal, {
      tickMs: 10, standbyMs: 10,
      tasks: [
        { name: "slow", everyMs: 10, run: async () => { slow++; await sleep(300); } },
        { name: "failing", everyMs: 10, run: async () => { throw new Error("broken"); } },
        { name: "quick", everyMs: 10, run: async () => void quick++ },
      ],
    });
    await until(() => quick >= 5);
    expect(slow).toBe(1);
    stop.abort();
    await loop;
  });
});

it("a lost error trigger still leads to an alert through the real loop", async () => {
  await pool.query(`INSERT INTO alert_rules (service_id, type, config) VALUES ($1, 'error_rate_threshold', '{"maxErrors": 1}')`, [serviceId]);
  await pool.query("INSERT INTO error_events (service_id, message, occurred_at) SELECT $1, 'x', now() FROM generate_series(1, 2)", [serviceId]);
  const stop = new AbortController();
  const loop = runMaintenance(stop.signal, { tickMs: 20 });
  await until(async () => (await count("incidents")) === 1);
  // The weekly test message is one of the tasks too.
  await until(async () => (await count("jobs WHERE payload->>'event' = 'test'")) === 1);
  await until(async () => (await count("check_schedules")) === 1);
  stop.abort();
  await loop;
});

it("exports history as one JSON object per line, before it is deleted", async () => {
  await pool.query(
    "INSERT INTO checks (service_id, checked_at, latency_ms, success, error_code) SELECT $1, '2026-01-01T00:00:00Z'::timestamptz + n * interval '1 day', n, true, 'X' FROM generate_series(0, 24) n", [serviceId]
  );
  await pool.query("INSERT INTO error_events (service_id, message, occurred_at) VALUES ($1, 'line\nbreak', '2026-01-01')", [serviceId]);
  const collect = async (...args: string[]) => {
    const lines: string[] = [];
    const code = await exportRows(args, async (line) => void lines.push(line), () => {}, 10);
    return { code, rows: lines.map((line) => JSON.parse(line)) };
  };
  const all = await collect("checks");
  expect(all.code).toBe(0);
  expect(all.rows.map((row) => row.latency_ms)).toEqual(Array.from({ length: 25 }, (_, n) => n));
  expect(all.rows[0]).toMatchObject({ service_id: serviceId, checked_at: "2026-01-01T00:00:00+00:00", error_code: "X" });
  expect((await collect("checks", "--before", "2026-01-11")).rows).toHaveLength(10);
  expect((await collect("errors")).rows).toMatchObject([{ message: "line\nbreak" }]);
  expect((await collect("users")).code).toBe(1);
  expect((await collect("checks", "--before", "someday")).code).toBe(1);
});
