"use strict";

/**
 * Upgrades a Phase 4 installation to the current version, goes back to Phase 4, which writes no rollups, and
 * forward again. Then the figures must be right, and the backfill must have filled the gap. On a throwaway server.
 * Needs the images of npm run test:stack; builds those of Phase 4 itself.
 *
 *   node scripts/rollback-rollups-test.js [--keep]
 */

const assert = require("assert/strict");
const { withPreviousVersion, until, step } = require("./lib/previousVersion");

/** The last commit on main before Phase 2. */
const PHASE_4 = "81602f3";

/** Buckets whose rollup differs from the raw checks. Those that a worker is writing to are left out. */
const WRONG = `SELECT count(*) FROM (
    SELECT service_id, date_bin('5 minutes', checked_at, '2000-01-01Z') AS bucket, count(*) AS total, count(*) FILTER (WHERE success) AS ok
    FROM checks GROUP BY 1, 2) c
  FULL JOIN check_rollups_5m r USING (service_id, bucket)
  WHERE (c.total, c.ok) IS DISTINCT FROM (r.total::bigint, r.ok::bigint)`;

async function main() {
  await withPreviousVersion("phase4", PHASE_4, async (server, { release, deploy, addService, newChecks }) => {
    const figures = (id) => {
      const token = server.signIn();
      const { uptime } = server.call("GET", `/v1/services/${id}`, { token }).body;
      const metrics = server.call("GET", `/v1/services/${id}/metrics?range=30d`, { token }).body;
      return { list: uptime["30d"], metrics: metrics.uptime };
    };
    const expected = (id) =>
      Number(server.sql(`SELECT round(100.0 * count(*) FILTER (WHERE success) / count(*), 2) FROM checks WHERE service_id = '${id}' AND checked_at >= now() - interval '30 days'`));
    /** Asked again for a moment, because a check can arrive between the questions. */
    const figuresAreRight = async (id) => {
      let seen;
      await until("the right figures", () => {
        seen = [expected(id), figures(id)];
        return seen[1].list === seen[0] && seen[1].metrics === seen[0];
      }, 15).catch(() => assert.fail(`wrong figures: ${JSON.stringify(seen)}`));
    };
    /** Checks of past days, as this version of the worker would have stored them. Every third one succeeded. */
    const history = (id, from, to) =>
      server.sql(`INSERT INTO checks (service_id, checked_at, latency_ms, success)
        SELECT '${id}', t, 40 + (random() * 900)::int, extract(minute FROM t)::int % 3 = 0
        FROM generate_series(date_trunc('day', now(), 'UTC') - interval '${from} days', date_trunc('day', now(), 'UTC') - interval '${to} days' - interval '1 second', '1 minute') t`);
    const days = (id) => Number(server.sql(`SELECT count(*) FROM check_rollups_1d WHERE service_id = '${id}' AND total > 0`));

    step("Phase 4 runs with 20 days of checks");
    const first = release("previous", "phase 4");
    server.install();
    deploy(first);
    const { id } = addService("From phase 4");
    server.sql(`UPDATE services SET created_at = now() - interval '40 days'`);
    history(id, 20, 6);
    await newChecks(id);
    const before = server.sql("SELECT now()");
    const kept = () => server.sql(`SELECT count(*) || md5(string_agg(c.id::text || checked_at || success || latency_ms, ',' ORDER BY c.id)) FROM checks c WHERE checked_at < '${before}'`);
    const checks = kept();

    step("upgrading applies 009 after 011, keeps the checks, and fills the rollups by itself");
    const second = release("current", "phase 2");
    deploy(second);
    assert.equal(server.sql("SELECT string_agg(left(name, 3), ',' ORDER BY applied_at) FROM schema_migrations WHERE name >= '008'"), "008,010,011,009");
    assert.equal(kept(), checks);
    await figuresAreRight(id);
    await until("the daily rows", () => days(id) === 14, 180);
    await newChecks(id);
    await figuresAreRight(id);

    step("going back to Phase 4 keeps it running, and it stores checks without rollups");
    deploy(first);
    assert.equal(kept(), checks);
    // As if it had run for days: this makes the gap in the days that count, not only in today.
    server.sql(`DELETE FROM check_rollups_1d WHERE bucket >= date_trunc('day', now(), 'UTC') - interval '6 days'`);
    history(id, 6, 0);
    server.sql(`INSERT INTO checks (service_id, checked_at, latency_ms, success)
      SELECT '${id}', date_trunc('day', now(), 'UTC') - interval '6 days 30 seconds' - n * interval '1 minute', 5, false FROM generate_series(1, 100) n`);
    await newChecks(id);
    const gap = Number(server.sql(WRONG));
    assert.ok(gap > 1000, `only ${gap} wrong rows`);
    const between = addService("From the rollback");
    await newChecks(between.id);

    step("going forward again, the figures are right");
    deploy(second);
    await until("the gap to be filled", () => days(id) === 20, 180);
    await figuresAreRight(id);

    step("the backfill leaves no wrong row, also when it is repeated during traffic");
    const backfill = () => server.compose("exec -T worker node packages/worker/dist/scripts/backfillRollups.js").split("\n").at(-1);
    console.log(`  rows that differed after the rollback: ${gap}. ${backfill()}`);
    console.log(`  ${backfill()}`);
    assert.equal(server.sql(WRONG), "0");
    await figuresAreRight(id);
    await figuresAreRight(between.id);
    await Promise.all([id, between.id].map(newChecks));
    console.log("Rollback test for rollups passed.");
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
