"use strict";

/**
 * Upgrades a Phase 1 installation that has errors to the current version, groups them, goes back to
 * Phase 1, and forward again, on a throwaway server. Needs the images of npm run test:stack; builds those
 * of Phase 1 itself.
 *
 *   node scripts/rollback-issues-test.js [--keep]
 */

const assert = require("assert/strict");
const { withPreviousVersion, step } = require("./lib/previousVersion");

/** The last commit on main before Phase 3. */
const PHASE_1 = "7a01f0a";

const failed = (number) => ({ message: `Order ${number} failed`, stackTrace: `Error: Order ${number} failed\n    at total (/app/src/cart.ts:${number}:1)` });

async function main() {
  await withPreviousVersion("phase1", PHASE_1, async (server, { release, deploy, addService, reportError, newChecks }) => {
    const stored = (key, body) => {
      const answer = reportError(key, body);
      assert.equal(answer.status, 201);
      return answer.body;
    };
    const backfill = () =>
      server.run("docker exec $(docker ps -q --filter label=com.docker.compose.service=api) node packages/api/dist/scripts/backfillIssues.js").split("\n").pop();
    const issues = (serviceId) => {
      const answer = server.call("GET", `/v1/services/${serviceId}/issues`, { token: server.signIn() });
      assert.equal(answer.status, 200);
      return answer.body.map(({ id, title, status, event_count }) => ({ id, title, status, event_count }));
    };

    step("Phase 1 runs with a service, checks and errors");
    const first = release("previous", "phase 1");
    server.install({});
    deploy(first);
    const service = addService("Shop");
    const key = service.apiKey;
    await newChecks(service.id);
    assert.equal("issueId" in stored(key, failed(1)), false);
    stored(key, failed(2));
    const before = server.sql("SELECT now()");
    const history = () =>
      server.sql(`SELECT (SELECT count(*) || md5(string_agg(c.id::text || checked_at || success, ',' ORDER BY c.id)) FROM checks c WHERE checked_at < '${before}'),
        (SELECT count(*) || md5(string_agg(e.id::text || occurred_at || message || stack_trace, ',' ORDER BY e.id)) FROM error_events e WHERE occurred_at < '${before}')`);
    const kept = history();

    step("upgrading keeps the data and the key, and the backfill groups the old errors");
    const second = release("current", "phase 3");
    deploy(second);
    assert.equal(server.sql("SELECT string_agg(left(name, 3), ',' ORDER BY name) FROM schema_migrations WHERE name >= '008'"), "008,010,011");
    assert.equal(history(), kept);
    assert.deepEqual(issues(service.id), []);
    const { issueId } = stored(key, failed(3));
    assert.equal(backfill(), "Grouped 2 error(s). New issues: 0.");
    assert.deepEqual(issues(service.id), [{ id: issueId, title: "Error: Order 3 failed", status: "open", event_count: 3 }]);
    assert.equal(server.call("PATCH", `/v1/issues/${issueId}`, { token: server.signIn(), body: { status: "resolved" } }).status, 200);

    step("going back to Phase 1 keeps everything running");
    deploy(first);
    await newChecks(service.id);
    assert.equal(history(), kept);
    assert.equal("issueId" in stored(key, failed(4)), false);
    const between = addService("From the rollback");
    stored(between.apiKey, failed(5));
    await newChecks(between.id);

    step("going forward again groups what arrived in between, and reopens what happened again");
    deploy(second);
    assert.equal(history(), kept);
    assert.equal(backfill(), "Grouped 2 error(s). New issues: 1.");
    assert.equal(backfill(), "Grouped 0 error(s). New issues: 0.");
    assert.deepEqual(issues(service.id), [{ id: issueId, title: "Error: Order 3 failed", status: "open", event_count: 4 }]);
    assert.deepEqual(issues(between.id).map(({ event_count }) => event_count), [1]);
    assert.equal(stored(key, failed(6)).issueId, issueId);
    await Promise.all([service.id, between.id].map(newChecks));
    console.log("Rollback test for issues passed.");
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
