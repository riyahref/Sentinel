"use strict";

/**
 * Runs two API containers behind nginx with compose.scale.yml. Proves that sign-in, limits and live updates
 * work on both, then stops one during traffic, and kills the other later, and counts the failed requests.
 *
 *   npm run test:scale -- [--skip-build]
 *
 * Its Compose project has a name of its own, so it never touches a real installation.
 */

const assert = require("assert/strict");
const { execFileSync } = require("child_process");
const { io } = require("socket.io-client");
const { describeMachine, percentile, sleep, until } = require("./lib/loadServers");
const { DOMAIN, Stack, secret } = require("./lib/stack");

const stack = new Stack("sentinel-scale-test", ["compose.scale.yml"]);
const step = (name) => console.log(`- ${name}`);
const docker = (...args) => execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const apis = () => stack.compose("ps", "-q", "api").trim().split(/\r?\n/);

/** Requests that each API answered, by route and status, from its own metrics. */
function answered(id, pattern) {
  const text = docker("exec", id, "wget", "-q", "-O", "-", "http://127.0.0.1:9101/metrics");
  return text.split("\n").filter((line) => line.startsWith("sentinel_http_request_duration_seconds_count") && pattern.test(line)).reduce((sum, line) => sum + Number(line.split(" ").at(-1)), 0);
}

async function checkSharedState(headers) {
  step("one sign-in is valid on both");
  for (let n = 0; n < 40; n++) assert.equal((await stack.call("GET", stack.site("/v1/services"), { headers })).status, 200);
  const reads = apis().map((id) => answered(id, /route="\/v1\/services\/?",status="200"/));
  console.log(`  answered by each: ${reads.join(", ")}`);
  assert.ok(reads.every((count) => count > 0) && reads.reduce((a, b) => a + b) === 40, "one API got no requests");

  step("a session is renewed on either, one step after the other");
  let cookie = (await stack.call("POST", stack.site("/v1/auth/login"), { body: stack.admin })).headers["set-cookie"][0].split(";")[0];
  for (let n = 0; n < 10; n++) {
    const renewed = await stack.call("POST", stack.site("/v1/auth/refresh"), { headers: { Cookie: cookie, Origin: stack.settings.ALLOWED_ORIGINS } });
    assert.equal(renewed.status, 200, renewed.text);
    cookie = renewed.headers["set-cookie"]?.[0].split(";")[0] ?? cookie;
  }
  const renewals = apis().map((id) => answered(id, /auth\/refresh",status="200"/));
  console.log(`  renewed by each: ${renewals.join(", ")}`);

  step("a limit counts for both together");
  const attempts = [];
  for (let n = 0; n < 12; n++) attempts.push((await stack.call("POST", stack.site("/v1/auth/login"), { body: { email: "nobody@sentinel.test", password: secret() } })).status);
  const refusals = apis().map((id) => [answered(id, /auth\/login",status="401"/), answered(id, /auth\/login",status="429"/)]);
  console.log(`  ${attempts.join(" ")}; wrong password and limited, by each: ${JSON.stringify(refusals)}`);
  // 5 a minute, and one more may be allowed again while the 12 are sent.
  const allowed = attempts.filter((status) => status === 401).length;
  assert.ok(allowed >= 5 && allowed <= 6 && attempts.includes(429), "each API counted for itself");
}

async function checkLiveUpdates(headers) {
  step("both send live updates, over polling and over WebSocket");
  const token = headers.Authorization.replace("Bearer ", "");
  for (const id of apis()) {
    const address = JSON.parse(docker("inspect", "-f", "{{json .NetworkSettings.Networks}}", id))[`${stack.project}_edge`].IPAddress;
    for (const transport of ["polling", "websocket"]) {
      const client = `
        const socket = require("socket.io-client").io("http://${address}:3000", { transports: ["${transport}"], reconnection: false,
          auth: { token: process.env.TOKEN }, extraHeaders: { Origin: "${stack.settings.ALLOWED_ORIGINS}" } });
        const finish = (result) => { console.log(result); process.exit(); };
        socket.on("connect_error", (error) => finish("refused: " + error.message));
        socket.on("service:status_changed", () => finish("update"));
        setTimeout(finish, 30000, "no update within 30s");`;
      assert.equal(stack.compose("exec", "-T", "-w", "/app/apps/dashboard", "-e", `TOKEN=${token}`, "dashboard", "node", "-e", client).trim(), "update", transport);
    }
  }
}

/** A dashboard behind nginx. Counts its updates and how often it had to connect again. */
function follow(headers, transport) {
  const seen = { updates: 0, connects: 0, lastUpdate: 0 };
  const socket = io(`https://${DOMAIN}:${stack.settings.HTTPS_PORT}`, {
    transports: [transport], agent: stack.agent, auth: { token: headers.Authorization.replace("Bearer ", "") },
    extraHeaders: { Origin: stack.settings.ALLOWED_ORIGINS }, forceNew: true,
  });
  socket.on("connect", () => seen.connects++);
  socket.on("service:status_changed", () => { seen.updates++; seen.lastUpdate = Date.now(); });
  return { seen, socket };
}

async function checkStopping(readers, apiKey) {
  step("traffic of 50 reads and 5 reported errors a second, while one API is stopped, started again, and the other is killed");
  const results = [];
  let running = true;
  let phase = "both run";
  const pending = new Set();
  const send = (kind, request) => {
    const entry = { kind, phase, at: performance.now() };
    const done = request().then(({ status }) => (entry.status = status), (error) => (entry.status = error.code ?? error.message)).then(() => {
      entry.ms = performance.now() - entry.at;
      results.push(entry);
      pending.delete(done);
    });
    pending.add(done);
  };
  const traffic = (async () => {
    const begin = performance.now();
    for (let n = 0; running; n++) {
      await sleep(Math.max(0, begin + n * 20 - performance.now()));
      send("read", () => stack.call("GET", stack.site("/v1/services"), { headers: readers[n % readers.length] }));
      if (n % 10 === 0) send("error", () => stack.call("POST", stack.site("/v1/errors"), { headers: { "X-Sentinel-Key": apiKey }, body: { message: `during traffic ${"abcdefghij"[n % 7]}` } }));
    }
  })();
  const followers = ["polling", "websocket"].map((transport) => [transport, follow(readers[0], transport)]);
  const [first, second] = apis();
  const inBackground = (...args) => new Promise((resolve, reject) => require("child_process").execFile("docker", args, (error) => (error ? reject(error) : resolve())));
  await sleep(6000);
  phase = "one was stopped";
  await inBackground("stop", first);
  await sleep(8000);
  phase = "it started again";
  await inBackground("start", first);
  await until("the first API", () => docker("inspect", "-f", "{{.State.Health.Status}}", first) === "healthy");
  await sleep(12_000); // nginx leaves a server that failed alone for 10 seconds.
  phase = "the other was killed";
  await inBackground("kill", second);
  await sleep(12_000);
  running = false;
  await traffic;
  await Promise.all(pending);

  for (const name of ["both run", "one was stopped", "it started again", "the other was killed"]) {
    const part = results.filter((entry) => entry.phase === name);
    const failed = part.filter(({ status }) => status !== 200 && status !== 201);
    const times = part.map(({ ms }) => ms);
    console.log(`  ${name}: ${part.length} requests, ${failed.length} failed${failed.length ? ` (${[...new Set(failed.map(({ kind, status }) => `${kind} ${status}`))].join(", ")})` : ""}, p95 ${percentile(times, 0.95).toFixed(0)} ms, slowest ${Math.max(...times).toFixed(0)} ms`);
  }
  const failed = results.filter(({ status }) => status !== 200 && status !== 201);
  const accepted = results.filter(({ kind, status }) => kind === "error" && status === 201).length;
  const stored = Number(stack.compose("exec", "-T", "postgres", "psql", "-U", "postgres", "-d", "sentinel", "-XAtc", "SELECT count(*) FROM error_events").trim());
  console.log(`  in total ${results.length} requests, ${failed.length} failed. Errors accepted ${accepted}, stored ${stored}`);
  assert.ok(stored >= accepted, "an accepted error is missing");
  assert.equal(failed.filter(({ phase: when }) => when === "both run").length, 0);
  // A killed process takes the requests it was answering with it. More than those must not fail.
  assert.ok(failed.length <= results.length * 0.01, `${failed.length} requests failed`);
  for (const [transport, { seen, socket }] of followers) {
    console.log(`  dashboard over ${transport}: ${seen.updates} live updates, connected ${seen.connects} time(s), last update ${((Date.now() - seen.lastUpdate) / 1000).toFixed(0)} s ago`);
    assert.ok(Date.now() - seen.lastUpdate < 15_000, `no live updates over ${transport} any more`);
    socket.disconnect();
  }
}

async function main() {
  await stack.prepare();
  if (!process.argv.includes("--skip-build")) {
    step("building the images");
    stack.compose("build");
  }
  try {
    step("starting the stack with two APIs");
    stack.start();
    console.log(`  ${describeMachine()}. Each API has a 512 MB limit`);
    assert.equal(apis().length, 2);
    const headers = await stack.signIn();
    const created = await stack.call("POST", stack.site("/v1/services"), { headers, body: { name: "Unreachable", url: "http://not-registered.invalid/health", checkIntervalSeconds: 5 } });
    assert.equal(created.status, 201, created.text);
    const readers = [];
    for (let n = 0; n < 5; n++) {
      const account = { email: `reader-${n}@sentinel.test`, password: secret() };
      assert.equal((await stack.call("POST", stack.site("/v1/users"), { headers, body: { ...account, role: "viewer" } })).status, 201);
      readers.push(await stack.signIn(account));
    }
    await checkSharedState(headers);
    await checkLiveUpdates(headers);
    await checkStopping(readers, JSON.parse(created.text).apiKey);
    console.log("Scale test passed.");
  } catch (error) {
    console.error(stack.compose("ps", "-a"));
    console.error(stack.compose("logs", "--tail", "15", "nginx", "api"));
    throw error;
  } finally {
    stack.remove();
  }
}

main().catch((error) => {
  console.error(error.stderr ? error.stderr.split("\n").slice(-15).join("\n") : error);
  process.exit(1);
});
