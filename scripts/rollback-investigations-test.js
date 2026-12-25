"use strict";

/**
 * Upgrades a Phase 3 installation with an open incident to the current version, looks what happens without AI
 * and with a model that can't be reached, goes back to Phase 3, and forward again, on a throwaway server.
 * Needs the images of npm run test:stack; builds those of Phase 3 itself.
 *
 *   node scripts/rollback-investigations-test.js [--keep]
 */

const assert = require("assert/strict");
const { withPreviousVersion, until, step } = require("./lib/previousVersion");

/** The last commit on main before Phase 4. */
const PHASE_3 = "2988932";
const failed = (number) => ({ message: `Order ${number} failed`, stackTrace: `Error: Order ${number} failed\n    at total (/app/src/cart.ts:${number}:1)` });

async function main() {
  await withPreviousVersion("phase3", PHASE_3, async (server, { release, deploy, addService, reportError, newChecks }) => {
    // Signing in is limited to 5 times a minute, and a token lasts 15 minutes.
    let session = { until: 0 };
    const token = () => {
      if (Date.now() > session.until) session = { token: server.signIn(), until: Date.now() + 10 * 60_000 };
      return session.token;
    };
    const set = (settings) =>
      server.run(`${Object.keys(settings).map((name) => `sed -i '/^${name}=/d' .env.production`).join("; ")}; cat >> .env.production`, Object.entries(settings).map(([name, value]) => `${name}=${value}\n`).join(""));
    const openIncident = async (id) => {
      const body = { type: "consecutive_failures", config: { count: 2 } };
      assert.equal(server.call("POST", `/v1/services/${id}/alert-rules`, { token: token(), body }).status, 201);
      await until(`an incident of ${id}`, () => server.sql(`SELECT count(*) FROM incidents WHERE service_id = '${id}'`) === "1");
      return server.sql(`SELECT id FROM incidents WHERE service_id = '${id}'`);
    };
    const slackHas = (text) => until(`Slack gets ${text}`, () => server.run("docker logs slack").includes(text));
    const latest = (incidentId) => {
      const list = server.call("GET", `/v1/incidents/${incidentId}/investigations`, { token: token() });
      assert.equal(list.status, 200);
      return list.body[0] && server.call("GET", `/v1/investigations/${list.body[0].id}`, { token: token() }).body;
    };
    const finished = async (incidentId, status, reason) => {
      let found;
      await until(`an analysis that is ${status}, ${reason}`, () => {
        found = latest(incidentId);
        return found?.status === status && found.status_reason === reason;
      }, 180);
      assert.equal(found.heuristic_report.category, "network_or_dns");
      return found;
    };

    step("Phase 3 runs with a service, checks, issues and an open incident");
    const first = release("previous", "phase 3");
    server.install({ SLACK_WEBHOOK_URL: "http://slack:8080/hook" });
    server.run("sed -i '/^AI_DATABASE_PASSWORD=/d' .env.production");
    deploy(first);
    server.run(`docker run -d --name slack --network sentinel_egress sentinel-stack/api:test node -e '
      require("http").createServer((req, res) => { req.on("data", (d) => console.log(String(d))); req.on("end", () => res.end("ok")); }).listen(8080)'`);
    const old = addService("From phase 3");
    assert.equal(reportError(old.apiKey, failed(1)).status, 201);
    assert.equal(reportError(old.apiKey, failed(2)).status, 201);
    const oldIncident = await openIncident(old.id);
    await slackHas("From phase 3");
    await newChecks(old.id);
    const before = server.sql("SELECT now()");
    const history = () =>
      server.sql(`SELECT (SELECT count(*) || md5(string_agg(c.id::text || checked_at || success, ',' ORDER BY c.id)) FROM checks c WHERE checked_at < '${before}'),
        (SELECT count(*) || md5(string_agg(e.id::text || occurred_at || message || issue_id, ',' ORDER BY e.id)) FROM error_events e WHERE occurred_at < '${before}'),
        (SELECT md5(string_agg(i.id::text || title || status, ',' ORDER BY i.id)) FROM issues i WHERE first_seen_at < '${before}'),
        (SELECT md5(id::text || opened_at || summary) FROM incidents WHERE id = '${oldIncident}'),
        (SELECT md5(string_agg(u.id::text || email || password_hash, ',')) FROM users u), (SELECT md5(string_agg(k.id::text || key_hash, ',')) FROM service_api_keys k WHERE service_id = '${old.id}')`);
    const kept = history();

    step("upgrading without AI_DATABASE_PASSWORD is refused, and Phase 3 keeps running");
    const second = release("current", "phase 4");
    const refused = server.deploy(second);
    assert.notEqual(refused.status, 0);
    assert.match(refused.output, /Set AI_DATABASE_PASSWORD/);
    await newChecks(old.id);

    step("upgrading keeps the data, and a new incident gets the report of the fixed rules without AI");
    set({ AI_DATABASE_PASSWORD: "a".repeat(48) });
    deploy(second);
    assert.equal(server.sql("SELECT string_agg(left(name, 3), ',' ORDER BY name) FROM schema_migrations WHERE name >= '008'"), "008,010,011");
    assert.equal(history(), kept);
    assert.equal(reportError(old.apiKey, failed(3)).status, 201);
    const withoutAi = addService("Without AI");
    const plain = await openIncident(withoutAi.id);
    await slackHas("Without AI");
    await finished(plain, "skipped", "ai_disabled");

    step("a model that can't be reached delays nothing");
    set({ AI_ENABLED: "true", GROQ_API_KEY: "not-a-real-key", GROQ_BASE_URL: "http://groq-is-down.invalid/openai/v1" });
    server.compose("up -d --wait api ai-worker");
    const withAi = addService("With AI");
    assert.equal(server.call("PATCH", `/v1/services/${withAi.id}`, { token: token(), body: { aiEnabled: true } }).status, 200);
    const watched = await openIncident(withAi.id);
    assert.equal(server.call("POST", `/v1/incidents/${watched}/investigations`, { token: token() }).status, 202);
    await slackHas("With AI");
    const fallback = await finished(watched, "fallback", "provider_unavailable");
    assert.equal(fallback.report, null);
    assert.ok(fallback.requests <= 4);
    await Promise.all([old.id, withAi.id].map(newChecks));

    step("going back to Phase 3 keeps everything running, also with an analysis still waiting");
    const late = addService("Just before the rollback");
    const waiting = await openIncident(late.id);
    deploy(first);
    assert.equal(server.run("docker ps -q --filter label=com.docker.compose.service=ai-worker"), "");
    assert.equal(history(), kept);
    await Promise.all([old.id, withAi.id, late.id].map(newChecks));
    assert.equal(reportError(old.apiKey, failed(4)).status, 201);
    const between = addService("From the rollback");
    await openIncident(between.id);
    await slackHas("From the rollback");
    assert.equal(server.sql("SELECT status FROM jobs WHERE queue = 'investigations' AND payload->>'incidentId' = '" + waiting + "'"), "queued");

    step("going forward again keeps the reports and finishes what was waiting");
    deploy(second);
    assert.equal(history(), kept);
    assert.equal(latest(watched).id, fallback.id);
    assert.ok((await latest(plain)).heuristic_report);
    await until("the waiting analysis", () => Boolean(latest(waiting)?.heuristic_report), 180);
    await Promise.all([old.id, between.id].map(newChecks));
    assert.ok(!server.compose("logs").includes("not-a-real-key"));
    console.log("Rollback test for investigations passed.");
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
