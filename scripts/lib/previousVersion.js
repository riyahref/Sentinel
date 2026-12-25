"use strict";

const { exec, execFileSync, spawnSync } = require("child_process");
const assert = require("assert/strict");
const path = require("path");
const { promisify } = require("util");
const { withTestServer, step } = require("./testServer");

const ROOT = path.resolve(__dirname, "../..");
const DOCKERFILES = {
  api: "packages/api/Dockerfile",
  collector: "packages/collector/Dockerfile",
  worker: "packages/worker/Dockerfile",
  notifier: "packages/notifier/Dockerfile",
  "ai-worker": "packages/ai-worker/Dockerfile",
  dashboard: "apps/dashboard/Dockerfile",
  backup: "deploy/backup/Dockerfile",
};

async function until(what, condition, seconds = 90) {
  const deadline = Date.now() + seconds * 1000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`Timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

/**
 * Builds the images of an earlier commit and starts a throwaway server that can deploy both versions.
 * `run` gets the server and helpers. `release("previous" | "current", message)` returns a version to deploy.
 */
async function withPreviousVersion(name, commit, run) {
  // Without autocrlf, so shell scripts keep their line ends on Windows.
  const archive = `git -c core.autocrlf=false archive ${commit}`;
  const isThere = (file) => spawnSync("git", ["cat-file", "-e", `${commit}:${file}`], { cwd: ROOT }).status === 0;
  const dockerfiles = Object.fromEntries(Object.entries(DOCKERFILES).filter(([, file]) => isThere(file)));
  const images = Object.fromEntries(Object.keys(dockerfiles).map((service) => [service, `sentinel-${name}/${service}:test`]));
  step(`building the images of ${commit}`);
  await Promise.all(
    Object.entries(dockerfiles).map(([service, file]) =>
      promisify(exec)(`${archive} | docker build -q -f ${file} -t ${images[service]} -`, { cwd: ROOT, maxBuffer: 1e8 })
    )
  );

  await withTestServer(name, Object.values(images), async (server) => {
    const files = execFileSync("git", ["-c", "core.autocrlf=false", "archive", commit, "deploy", "compose.production.yml"], { cwd: ROOT });
    execFileSync("docker", ["exec", "-i", server.name, "sh", "-c", "mkdir -p /srv/previous && tar -C /srv/previous -xf -"], { input: files });
    server.run("mkdir /srv/current && cp -r /srv/work/deploy /srv/work/compose.production.yml /srv/current/");

    const report = (key, body) =>
      server.run(`curl -sS -w '\\n%{http_code}' --cacert /etc/sentinel/tls/live/sentinel.test/fullchain.pem --resolve sentinel.test:443:127.0.0.1 \
        -H 'Content-Type: application/json' -H @- -d '${JSON.stringify(body)}' https://sentinel.test/v1/errors`, `X-Sentinel-Key: ${key}`).split("\n");
    await run(server, {
      release(version, message) {
        server.run(`rm -rf /srv/work/deploy && cp -r /srv/${version}/deploy /srv/${version}/compose.production.yml /srv/work/`);
        return version === "previous" ? server.release(message, images, Object.keys(images)) : server.release(message);
      },
      deploy(version) {
        const { status, output } = server.deploy(version);
        assert.equal(status, 0, output);
      },
      addService(serviceName) {
        const created = server.call("POST", "/v1/services", {
          token: server.signIn(),
          body: { name: serviceName, url: "http://not-registered.invalid/", checkIntervalSeconds: 5 },
        });
        assert.equal(created.status, 201);
        return created.body;
      },
      /** Sends one error with a service key and returns the answer. */
      reportError(key, body = { message: "x" }) {
        const lines = report(key, body);
        const status = Number(lines.pop());
        return { status, body: JSON.parse(lines.join("\n") || "null") };
      },
      async newChecks(id) {
        const since = server.sql("SELECT now()");
        await until(`a new check of ${id}`, () => server.sql(`SELECT count(*) FROM checks WHERE service_id = '${id}' AND checked_at > '${since}'`) !== "0");
      },
    });
  });
}

module.exports = { withPreviousVersion, until, step };
