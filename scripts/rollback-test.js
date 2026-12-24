"use strict";

/**
 * Upgrades a Phase 0 installation that has data and an open incident to the current version, goes back to
 * Phase 0, and forward again, on a throwaway server. Needs the images of npm run test:stack; builds those of Phase 0 itself.
 *
 *   node scripts/rollback-test.js [--keep]
 */

const assert = require("assert/strict");
const { withPreviousVersion, until, step } = require("./lib/previousVersion");

/** The last commit on main before Phase 1. */
const PHASE_0 = "21098c9";

async function main() {
  await withPreviousVersion("phase0", PHASE_0, async (server, { release, deploy, addService, reportError, newChecks }) => {
    const works = (key) => reportError(key).status === 201;
    const open = (id) => server.sql(`SELECT count(*) FROM incidents WHERE service_id = '${id}' AND resolved_at IS NULL`);
    const addRule = (id) =>
      server.call("POST", `/v1/services/${id}/alert-rules`, { token: server.signIn(), body: { type: "consecutive_failures", config: { count: 2 } } });

    step("Phase 0 runs with a service, a key, checks and an open incident");
    const first = release("previous", "phase 0");
    // Nothing listens at this address until the end, so every notification fails.
    server.install({ SLACK_WEBHOOK_URL: "http://slack:8080/hook" });
    deploy(first);
    const old = addService("From phase 0");
    const oldKey = old.apiKey;
    assert.equal(addRule(old.id).status, 201);
    await until("an incident", () => open(old.id) === "1");
    assert.ok(works(oldKey));
    const history = () => server.sql(`SELECT count(*), md5(string_agg(c.id::text || checked_at || success, ',' ORDER BY c.id)) FROM checks c WHERE checked_at < '${before}'`);
    const before = server.sql("SELECT now()");
    await newChecks(old.id);
    const kept = history();
    const incident = server.sql("SELECT id, opened_at FROM incidents");

    step("upgrading keeps the data, the key and the incident");
    const second = release("current", "current version");
    deploy(second);
    assert.equal(server.sql("SELECT count(*) FROM schema_migrations WHERE name LIKE '008%'"), "1");
    await newChecks(old.id);
    assert.equal(history(), kept);
    assert.equal(server.sql("SELECT id, opened_at FROM incidents"), incident);
    assert.ok(works(oldKey));
    const waiting = addService("From phase 1");
    assert.equal(addRule(waiting.id).status, 201);
    await until("a second incident", () => open(waiting.id) === "1");
    const added = server.call("POST", `/v1/services/${old.id}/api-keys`, { token: server.signIn(), body: { name: "second", scopes: ["errors:write"] } });
    assert.equal(added.status, 201);
    assert.ok(works(added.body.key));

    step("going back to Phase 0 keeps everything running");
    deploy(first);
    await Promise.all([old.id, waiting.id].map(newChecks));
    assert.equal(history(), kept);
    assert.ok(works(oldKey) && works(waiting.apiKey));
    assert.equal(open(old.id), "1");
    const between = addService("From the rollback");
    await newChecks(between.id);
    assert.ok(works(between.apiKey));

    step("going forward again repairs what Phase 0 left out, and sends what was waiting");
    server.run(`docker run -d --name slack --network sentinel_egress sentinel-stack/api:test node -e '
      require("http").createServer((req, res) => { req.on("data", (d) => console.log(String(d))); req.on("end", () => res.end("ok")); }).listen(8080)'`);
    deploy(second);
    await until("the schedule and key of the service made in between", () => works(between.apiKey), 90);
    await Promise.all([old.id, waiting.id, between.id].map(newChecks));
    assert.equal(history(), kept);
    assert.ok([oldKey, waiting.apiKey, added.body.key].every(works));
    assert.equal(open(waiting.id), "1");
    server.sql("UPDATE jobs SET run_at = now() WHERE status = 'queued'");
    await until("the waiting notification", () =>
      server.sql(`SELECT d.status FROM notification_deliveries d JOIN incidents i ON i.id = d.incident_id WHERE i.service_id = '${waiting.id}'`) === "sent");
    assert.match(server.run("docker logs slack"), /From phase 1/);
    console.log("Rollback test passed.");
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
