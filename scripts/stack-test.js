"use strict";

/**
 * Starts compose.production.yml with throwaway secrets and a self-signed certificate, uses it through
 * nginx the way a browser does, replaces every container, and removes everything again.
 *
 *   [E2E_ONLY=incidents] node scripts/stack-test.js [--skip-build] [--keep]
 *
 * The browser tests in e2e/ run against the same stack. They need: npx playwright install chromium
 *
 * Its Compose project has a name of its own, so it never touches a real installation.
 */

const assert = require("assert/strict");
const { execFileSync } = require("child_process");
const { randomBytes } = require("crypto");
const fs = require("fs");
const http = require("http");
const https = require("https");
const net = require("net");
const os = require("os");
const path = require("path");
const { io } = require("socket.io-client");

const ROOT = path.resolve(__dirname, "..");
const DOMAIN = "sentinel.test";
const PROJECT = `sentinel-stack-test-${process.pid}`;
const secret = () => randomBytes(24).toString("hex");

const work = fs.mkdtempSync(path.join(os.tmpdir(), "sentinel-stack-"));
const envFile = path.join(work, "env");
const admin = { email: "admin@sentinel.test", password: secret() };
let settings;
let certificate;
let agent;

function freePort() {
  return new Promise((resolve) => {
    const server = net.createServer().listen(0, () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** The caller's environment is left out, because it would win over the file. */
function compose(...args) {
  const { PATH, Path, HOME, USERPROFILE, SystemRoot, ProgramFiles, ProgramData, APPDATA, LOCALAPPDATA, TEMP, DOCKER_HOST } = process.env;
  return execFileSync(
    "docker",
    ["compose", "-p", PROJECT, "--env-file", envFile, "-f", path.join(ROOT, "compose.production.yml"), ...args],
    {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 64 * 1024 * 1024,
      env: { PATH: PATH ?? Path, HOME, USERPROFILE, SystemRoot, ProgramFiles, ProgramData, APPDATA, LOCALAPPDATA, TEMP, DOCKER_HOST },
    }
  );
}

const toThisMachine = (_host, options, done) =>
  options.all ? done(null, [{ address: "127.0.0.1", family: 4 }]) : done(null, "127.0.0.1", 4);

function call(method, url, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const isTls = url.startsWith("https:");
    const request = (isTls ? https : http).request(
      url,
      { method, headers: { ...(body && { "Content-Type": "application/json" }), ...headers }, lookup: toThisMachine, ...(isTls && { agent }) },
      (response) => {
        let text = "";
        response.on("data", (chunk) => (text += chunk));
        response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, text }));
      }
    );
    request.on("error", reject);
    request.end(body && JSON.stringify(body));
  });
}

const site = (pathname) => `https://${DOMAIN}:${settings.HTTPS_PORT}${pathname}`;
const signIn = async () => {
  const response = await call("POST", site("/v1/auth/login"), { body: admin });
  assert.equal(response.status, 200, response.text);
  return { Authorization: `Bearer ${JSON.parse(response.text).accessToken}` };
};

function step(name) {
  console.log(`- ${name}`);
}

async function prepare() {
  settings = {
    SENTINEL_DOMAIN: DOMAIN,
    SENTINEL_IMAGE_PREFIX: "sentinel-stack",
    SENTINEL_VERSION: "test",
    TLS_DIRECTORY: path.join(work, "tls").replace(/\\/g, "/"),
    HTTP_PORT: await freePort(),
    HTTPS_PORT: await freePort(),
    POSTGRES_PASSWORD: secret(),
    REDIS_PASSWORD: secret(),
    JWT_SECRET: secret(),
    AI_DATABASE_PASSWORD: secret(),
    // Never the real provider. See scripts/lib/fakeGroq.js.
    AI_ENABLED: "true",
    GROQ_API_KEY: secret(),
    GROQ_BASE_URL: "http://fake-groq:8080/openai/v1",
    AI_TOKENS_PER_MINUTE: "1000000",
    AI_REQUESTS_PER_MINUTE: "1000",
    AI_TOKENS_PER_DAY: "10000000",
    AI_REQUESTS_PER_DAY: "10000",
    SENTINEL_ADMIN_EMAIL: admin.email,
    SENTINEL_ADMIN_PASSWORD: admin.password,
    MONITOR_ALLOWED_PRIVATE_CIDRS: "",
    SLACK_WEBHOOK_URL: "",
  };
  settings.ALLOWED_ORIGINS = `https://${DOMAIN}:${settings.HTTPS_PORT}`;
  fs.writeFileSync(envFile, Object.entries(settings).map(([name, value]) => `${name}=${value}\n`).join(""), { mode: 0o600 });

  const live = path.join(work, "tls", "live", DOMAIN);
  fs.mkdirSync(live, { recursive: true });
  execFileSync("openssl", [
    "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2",
    "-subj", `/CN=${DOMAIN}`, "-addext", `subjectAltName=DNS:${DOMAIN}`,
    "-keyout", path.join(live, "privkey.pem"), "-out", path.join(live, "fullchain.pem"),
  ], { stdio: "ignore", env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
  certificate = fs.readFileSync(path.join(live, "fullchain.pem"));
  // The certificate is verified, so a wrong or missing one fails the test.
  agent = new https.Agent({ ca: certificate, lookup: toThisMachine });
}

const containers = () =>
  compose("ps", "-a", "--format", "json").trim().split(/\r?\n/).map((line) => JSON.parse(line));

async function checkEntrance() {
  step("HTTP redirects to HTTPS on the configured name");
  const redirect = await call("GET", `http://localhost:${settings.HTTP_PORT}/services?x=1`);
  assert.equal(redirect.status, 301);
  assert.equal(redirect.headers.location, `https://${DOMAIN}/services?x=1`);

  step("the dashboard answers with security headers and a new nonce per page");
  const pages = [await call("GET", site("/login")), await call("GET", site("/login"))];
  const nonces = pages.map(({ status, headers, text }) => {
    assert.equal(status, 200);
    assert.ok(headers["strict-transport-security"]);
    assert.equal(headers["x-content-type-options"], "nosniff");
    const nonce = /script-src [^;]*'nonce-([^']+)'/.exec(headers["content-security-policy"])[1];
    const scripts = text.match(/<script\b[^>]*>/g);
    assert.ok(scripts.length > 0 && scripts.every((tag) => tag.includes(`nonce="${nonce}"`)), "a script has no nonce");
    return nonce;
  });
  assert.notEqual(nonces[0], nonces[1]);

  step("another host name gets no certificate");
  await assert.rejects(call("GET", `https://other.test:${settings.HTTPS_PORT}/`), /alert|unrecognized/i);

  step("the API answers through nginx");
  assert.equal((await call("GET", site("/healthz"))).status, 200);
  assert.equal((await call("GET", site("/v1/services"))).status, 401);

  step("/metrics and /readyz answer inside, and not through nginx");
  for (const [service, port] of [["api", 9101], ["collector", 9102], ["worker", 9103], ["notifier", 9104], ["ai-worker", 9105]]) {
    const inside = (pathname) => compose("exec", "-T", service, "wget", "-q", "-O", "-", `http://127.0.0.1:${port}${pathname}`);
    assert.equal(JSON.parse(inside("/readyz")).status, "ready", service);
    assert.match(inside("/metrics"), /process_cpu_seconds_total/, service);
  }
  for (const pathname of ["/metrics", "/readyz", "/metrics/", "/readyz?x=1", "//metrics", "/v1/../metrics"]) {
    assert.equal((await call("GET", site(pathname))).status, 404, pathname);
  }
}

async function checkLiveUpdates(headers) {
  step("a new service is checked and its result arrives as a live update");
  const socket = io(`https://${DOMAIN}:${settings.HTTPS_PORT}`, {
    transports: ["websocket"],
    agent,
    auth: { token: headers.Authorization.replace("Bearer ", "") },
    extraHeaders: { Origin: settings.ALLOWED_ORIGINS },
  });
  try {
    await new Promise((resolve, reject) => socket.once("connect", resolve).once("connect_error", reject));
    const updates = [];
    const wanted = { id: null, resolve: null };
    const arrived = new Promise((resolve, reject) => {
      wanted.resolve = resolve;
      setTimeout(() => reject(new Error(`No live update within 60s. Got: ${JSON.stringify(updates)}`)), 60_000).unref();
    });
    socket.on("service:status_changed", (update) => {
      updates.push(update);
      if (update.serviceId === wanted.id) wanted.resolve();
    });
    const created = await call("POST", site("/v1/services"), {
      headers,
      body: { name: "Unreachable", url: "http://not-registered.invalid/health", checkIntervalSeconds: 5 },
    });
    assert.equal(created.status, 201, created.text);
    wanted.id = JSON.parse(created.text).id;
    await arrived;
    return wanted.id;
  } finally {
    socket.disconnect();
  }
}

/** The dashboard's own server forwards sockets too, for installations and development without nginx. */
async function checkLiveUpdatesWithoutNginx(headers, transport) {
  step(`live updates arrive over ${transport} through Next.js itself`);
  const client = `
    const socket = require("socket.io-client").io("http://127.0.0.1:3001", {
      transports: ["${transport}"],
      reconnection: false,
      auth: { token: process.env.TOKEN },
      extraHeaders: { Origin: "${settings.ALLOWED_ORIGINS}" },
    });
    const finish = (result) => { console.log(result); process.exit(); };
    socket.on("connect_error", (error) => finish("refused: " + error.message + " " + (error.context?.status ?? "")));
    socket.on("service:status_changed", () => finish("update over " + socket.io.engine.transport.name));
    setTimeout(finish, 30000, "no update within 30s");`;
  const token = headers.Authorization.replace("Bearer ", "");
  const result = compose("exec", "-T", "-w", "/app/apps/dashboard", "-e", `TOKEN=${token}`, "dashboard", "node", "-e", client);
  assert.equal(result.trim(), `update over ${transport}`);
}

function checkIsolation() {
  step("only nginx publishes ports");
  const all = containers();
  const published = all.flatMap(({ Service, Publishers }) =>
    (Publishers ?? []).filter((port) => port.PublishedPort).map((port) => `${Service}:${port.TargetPort}`)
  );
  assert.deepEqual([...new Set(published)].sort(), ["nginx:443", "nginx:80"]);

  step("each container has only the secrets it needs");
  const holders = Object.fromEntries(
    ["POSTGRES_PASSWORD", "AI_DATABASE_PASSWORD", "GROQ_API_KEY", "REDIS_PASSWORD", "JWT_SECRET", "SENTINEL_ADMIN_PASSWORD"].map((name) => [
      name,
      all
        .filter(({ ID }) => execFileSync("docker", ["inspect", ID], { encoding: "utf8" }).includes(settings[name]))
        .map(({ Service }) => Service)
        .sort(),
    ])
  );
  assert.deepEqual(holders, {
    POSTGRES_PASSWORD: ["api", "collector", "migrate", "notifier", "postgres", "worker"],
    AI_DATABASE_PASSWORD: ["ai-worker", "migrate"],
    GROQ_API_KEY: ["ai-worker"],
    REDIS_PASSWORD: ["ai-worker", "api", "collector", "notifier", "redis", "worker"],
    JWT_SECRET: ["api"],
    SENTINEL_ADMIN_PASSWORD: ["api"],
  });

  step("our containers don't run as root");
  for (const service of ["api", "collector", "worker", "notifier", "ai-worker", "dashboard"]) {
    assert.notEqual(compose("exec", "-T", service, "id", "-u").trim(), "0", service);
  }

  step("migrations ran in their own step and not in the API");
  assert.match(compose("logs", "--no-log-prefix", "migrate"), /Applied migration/);
  assert.doesNotMatch(compose("logs", "--no-log-prefix", "api"), /Applied migration/);
}

const listServices = async () => {
  const list = await call("GET", site("/v1/services"), { headers: await signIn() });
  assert.equal(list.status, 200, list.text);
  return JSON.parse(list.text).map(({ id }) => id);
};

async function checkRedeploy(serviceId) {
  const before = await listServices();
  assert.ok(before.includes(serviceId));
  for (const [name, redeploy] of [
    ["replacing every container", () => start("--force-recreate")],
    ["removing the stack and starting it again", () => (compose("down"), start())],
  ]) {
    step(`HTTPS, accounts and data survive ${name}`);
    redeploy();
    assert.deepEqual(await listServices(), before);
  }
}

async function runBrowserTests(headers) {
  step("browser tests");
  const accounts = [...Array(15).fill("admin"), ...Array(5).fill("viewer")].map((role, n) => ({
    email: `browser-${n}@sentinel.test`,
    password: secret(),
    role,
  }));
  for (const account of accounts) {
    const created = await call("POST", site("/v1/users"), { headers, body: account });
    assert.equal(created.status, 201, created.text);
  }
  execFileSync(process.execPath, [require.resolve("@playwright/test/cli"), "test", "-c", path.join(ROOT, "e2e"), ...(process.env.E2E_ONLY ? [process.env.E2E_ONLY] : [])], {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, E2E_BASE_URL: settings.ALLOWED_ORIGINS, E2E_ACCOUNTS: JSON.stringify(accounts) },
  });
}

const FAKE_GROQ = `${PROJECT}-fake-groq`;

function startFakeGroq() {
  step("a stand-in for Groq");
  const docker = (...args) => execFileSync("docker", args, { stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
  docker("create", "--name", FAKE_GROQ, "--network", `${PROJECT}_egress`, "--network-alias", "fake-groq", "-e", `FAKE_GROQ_KEY=${settings.GROQ_API_KEY}`, "sentinel-stack/ai-worker:test", "node", "/tmp/fakeGroq.js");
  docker("cp", path.join(__dirname, "lib/fakeGroq.js"), `${FAKE_GROQ}:/tmp/fakeGroq.js`);
  docker("start", FAKE_GROQ);
}

/** The key must be in no table and no log. */
function checkTheKeyStaysInside() {
  step("the model was asked, and its key is in no log and not in the database");
  assert.match(execFileSync("docker", ["logs", FAKE_GROQ], { encoding: "utf8" }), /request for the report/);
  assert.ok(!compose("logs").includes(settings.GROQ_API_KEY));
  assert.ok(!compose("exec", "-T", "postgres", "pg_dump", "-U", "postgres", "sentinel").includes(settings.GROQ_API_KEY));
}

function start(...args) {
  compose("up", "-d", "--no-build", "--wait", "--wait-timeout", "180", ...args);
}

async function main() {
  await prepare();
  if (!process.argv.includes("--skip-build")) {
    step("building the images");
    compose("--profile", "backup", "build");
  }
  try {
    step("starting the stack");
    start();
    await checkEntrance();
    const headers = await signIn();

    step("private targets are blocked");
    const blocked = await call("POST", site("/v1/services"), { headers, body: { name: "Private", url: "http://10.0.0.5/" } });
    assert.equal(JSON.parse(blocked.text).error.code, "TARGET_NOT_ALLOWED");

    const serviceId = await checkLiveUpdates(headers);
    await checkLiveUpdatesWithoutNginx(headers, "polling");
    await checkLiveUpdatesWithoutNginx(headers, "websocket");
    checkIsolation();
    startFakeGroq();
    await runBrowserTests(headers);
    checkTheKeyStaysInside();
    await checkRedeploy(serviceId);
    console.log("Stack test passed.");
  } catch (error) {
    console.error(compose("ps", "-a"));
    console.error(compose("logs", "--tail", "30"));
    throw error;
  } finally {
    if (process.argv.includes("--keep")) {
      console.log(`Kept project ${PROJECT}, settings in ${envFile}`);
    } else {
      execFileSync("docker", ["rm", "-f", FAKE_GROQ], { stdio: "ignore" });
      compose("down", "-v", "--remove-orphans");
      fs.rmSync(work, { recursive: true, force: true });
    }
  }
}

main().catch((error) => {
  console.error(error.stderr ? error.stderr.split("\n").slice(-15).join("\n") : error);
  process.exit(1);
});
