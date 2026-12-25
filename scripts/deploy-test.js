"use strict";

/**
 * Rehearses deploy/deploy.sh on a throwaway server: a first deploy, an upgrade, and three bad versions
 * after which the previous one must run again. Needs the images of npm run test:stack.
 *
 *   node scripts/deploy-test.js [--keep]
 */

const assert = require("assert/strict");
const { withTestServer, step } = require("./lib/testServer");

withTestServer("deploy", [], async (server) => {
  // The API stops at once, after its new migration has run.
  server.run(`docker build -q -t broken/api - <<'END'
FROM sentinel-stack/api:test
USER root
RUN echo 'CREATE TABLE from_the_broken_version (id INT);' > packages/api/dist/db/migrations/900_broken.sql
USER node
CMD ["node", "-e", "process.exit(1)"]
END`);
  // Every container runs and is healthy, but no check result is ever stored.
  server.run(`docker build -q -t idle/worker - <<'END'
FROM sentinel-stack/worker:test
CMD ["node", "-e", "setInterval(() => {}, 1000)"]
END`);
  server.run(`docker build -q -t broken/migrate - <<'END'
FROM sentinel-stack/api:test
USER root
RUN echo 'SELECT 1 / 0;' > packages/api/dist/db/migrations/901_broken.sql
USER node
END`);

  const first = server.release("first");
  server.install();
  const running = () =>
    server.compose("ps --format '{{.Service}} {{.Image}}'").split("\n").filter((line) => line.includes("sentinel/"));
  const assertRunning = (version) => {
    assert.equal(running().length, 6);
    assert.ok(running().every((line) => line.endsWith(`:${version}`)), running().join("\n"));
    assert.equal(server.run("sed -n 's/^SENTINEL_VERSION=//p' .env.production"), version);
    assert.equal(server.run("git rev-parse HEAD"), version);
    assert.equal(server.run("stat -c %a .env.production"), "600");
  };

  step("the first deploy starts an empty installation");
  let result = server.deploy(first);
  assert.equal(result.status, 0, result.output);
  assertRunning(first);
  const created = server.call("POST", "/v1/services", {
    token: server.signIn(),
    body: { name: "Kept", url: "http://not-registered.invalid/", checkIntervalSeconds: 5 },
  });
  assert.equal(created.status, 201);

  step("an upgrade keeps the data and saves the database first");
  const second = server.release("second");
  result = server.deploy(second);
  assert.equal(result.status, 0, result.output);
  assertRunning(second);
  assert.equal(server.sql("SELECT name FROM services"), "Kept");
  assert.equal(server.run("stat -c %a backups"), "700");
  assert.match(server.run("stat -c '%a %n' backups/*.dump"), new RegExp(`600 backups/before-${second.slice(0, 12)}`));

  step("wrong use is refused and changes nothing");
  for (const [version, message] of [
    ["", /usage/],
    ["main", /usage/],
    ["0".repeat(40), /unknown/],
  ]) {
    result = server.deploy(version);
    assert.notEqual(result.status, 0);
    assert.match(result.output, message);
  }
  server.run("echo '# local' >> compose.production.yml");
  assert.match(server.deploy(second).output, /local changes/);
  server.run("git checkout -q compose.production.yml");
  const locked = server.try(`exec 8>backups/.lock; flock -n 8; deploy/deploy.sh ${second}`);
  assert.notEqual(locked.status, 0);
  assert.match(locked.output, /another deploy, backup or restore is running/);
  assertRunning(second);

  for (const [name, images] of [
    ["an API that stops", { api: "broken/api" }],
    ["a worker that stores nothing", { worker: "idle/worker" }],
    ["a migration that fails", { api: "broken/migrate" }],
  ]) {
    step(`${name}: the previous version runs again`);
    const bad = server.release(name, images);
    const started = Date.now();
    result = server.deploy(bad);
    assert.notEqual(result.status, 0, result.output);
    assert.match(result.output, new RegExp(`${second} is running again`));
    assertRunning(second);
    assert.equal(server.call("GET", `/v1/services/${created.body.id}`, { token: server.signIn() }).body.name, "Kept");
    console.log(`  back after ${Math.round((Date.now() - started) / 1000)}s`);
  }
  assert.equal(server.sql("SELECT to_regclass('from_the_broken_version') IS NOT NULL"), "t");

  step("a good version can follow");
  const last = server.release("last");
  result = server.deploy(last);
  assert.equal(result.status, 0, result.output);
  assertRunning(last);
  console.log("Deploy test passed.");
}).catch((error) => {
  console.error(error);
  process.exit(1);
});
