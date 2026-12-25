"use strict";

/**
 * Starts compose.production.yml under a project name of its own, with throwaway secrets and a self-signed
 * certificate. Used by stack-test.js and scale-test.js.
 */

const { execFileSync } = require("child_process");
const { randomBytes } = require("crypto");
const fs = require("fs");
const http = require("http");
const https = require("https");
const net = require("net");
const os = require("os");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");
const DOMAIN = "sentinel.test";
const secret = () => randomBytes(24).toString("hex");

function freePort() {
  return new Promise((resolve) => {
    const server = net.createServer().listen(0, () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

const toThisMachine = (_host, options, done) =>
  options.all ? done(null, [{ address: "127.0.0.1", family: 4 }]) : done(null, "127.0.0.1", 4);

class Stack {
  /** `overrides` are Compose files that are added to compose.production.yml. */
  constructor(name, overrides = []) {
    this.project = `${name}-${process.pid}`;
    this.files = ["compose.production.yml", ...overrides].flatMap((file) => ["-f", path.join(ROOT, file)]);
    this.work = fs.mkdtempSync(path.join(os.tmpdir(), "sentinel-stack-"));
    this.envFile = path.join(this.work, "env");
    this.admin = { email: "admin@sentinel.test", password: secret() };
  }

  /** The caller's environment is left out, because it would win over the file. */
  compose(...args) {
    const { PATH, Path, HOME, USERPROFILE, SystemRoot, ProgramFiles, ProgramData, APPDATA, LOCALAPPDATA, TEMP, DOCKER_HOST } = process.env;
    return execFileSync("docker", ["compose", "-p", this.project, "--env-file", this.envFile, ...this.files, ...args], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 64 * 1024 * 1024,
      env: { PATH: PATH ?? Path, HOME, USERPROFILE, SystemRoot, ProgramFiles, ProgramData, APPDATA, LOCALAPPDATA, TEMP, DOCKER_HOST },
    });
  }

  call(method, url, { headers = {}, body } = {}) {
    return new Promise((resolve, reject) => {
      const isTls = url.startsWith("https:");
      const request = (isTls ? https : http).request(
        url,
        { method, headers: { ...(body && { "Content-Type": "application/json" }), ...headers }, lookup: toThisMachine, ...(isTls && { agent: this.agent }) },
        (response) => {
          let text = "";
          response.on("data", (chunk) => (text += chunk));
          response.on("error", reject);
          response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, text }));
        }
      );
      request.on("error", reject);
      request.end(body && JSON.stringify(body));
    });
  }

  site(pathname) {
    return `https://${DOMAIN}:${this.settings.HTTPS_PORT}${pathname}`;
  }

  /** Returns the headers of a signed-in request. */
  async signIn(account = this.admin) {
    const response = await this.call("POST", this.site("/v1/auth/login"), { body: account });
    if (response.status !== 200) throw new Error(`Login answered ${response.status}: ${response.text}`);
    return { Authorization: `Bearer ${JSON.parse(response.text).accessToken}` };
  }

  async prepare(extraSettings = {}) {
    this.settings = {
      SENTINEL_DOMAIN: DOMAIN,
      SENTINEL_IMAGE_PREFIX: "sentinel-stack",
      SENTINEL_VERSION: "test",
      TLS_DIRECTORY: path.join(this.work, "tls").replace(/\\/g, "/"),
      HTTP_PORT: await freePort(),
      HTTPS_PORT: await freePort(),
      POSTGRES_PASSWORD: secret(),
      REDIS_PASSWORD: secret(),
      JWT_SECRET: secret(),
      AI_DATABASE_PASSWORD: secret(),
      SENTINEL_ADMIN_EMAIL: this.admin.email,
      SENTINEL_ADMIN_PASSWORD: this.admin.password,
      MONITOR_ALLOWED_PRIVATE_CIDRS: "",
      SLACK_WEBHOOK_URL: "",
      ...extraSettings,
    };
    this.settings.ALLOWED_ORIGINS = `https://${DOMAIN}:${this.settings.HTTPS_PORT}`;
    fs.writeFileSync(this.envFile, Object.entries(this.settings).map(([name, value]) => `${name}=${value}\n`).join(""), { mode: 0o600 });

    const live = path.join(this.work, "tls", "live", DOMAIN);
    fs.mkdirSync(live, { recursive: true });
    execFileSync("openssl", [
      "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2",
      "-subj", `/CN=${DOMAIN}`, "-addext", `subjectAltName=DNS:${DOMAIN}`,
      "-keyout", path.join(live, "privkey.pem"), "-out", path.join(live, "fullchain.pem"),
    ], { stdio: "ignore", env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
    // The certificate is verified, so a wrong or missing one fails the test.
    this.agent = new https.Agent({ ca: fs.readFileSync(path.join(live, "fullchain.pem")), lookup: toThisMachine });
  }

  start(...args) {
    this.compose("up", "-d", "--no-build", "--wait", "--wait-timeout", "180", ...args);
  }

  containers() {
    return this.compose("ps", "-a", "--format", "json").trim().split(/\r?\n/).map((line) => JSON.parse(line));
  }

  remove() {
    this.compose("down", "-v", "--remove-orphans");
    fs.rmSync(this.work, { recursive: true, force: true });
  }
}

module.exports = { DOMAIN, Stack, secret };
