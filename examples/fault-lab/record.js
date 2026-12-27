"use strict";

/**
 * Plays scenarios for real and records what Sentinel stores about them. Needs Docker and `npm run build`.
 *
 *   node examples/fault-lab/record.js              every scenario without a recording
 *   node examples/fault-lab/record.js d01 h07      these, again
 *
 * Uses three throwaway containers and a network of its own, without a way out to the internet.
 */

const { execFileSync, spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");
const RECORDINGS = path.join(__dirname, "recordings");
const AT_ONCE = 14;
const PASSWORD = "postgres";

const docker = (...args) => execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, MSYS_NO_PATHCONV: "1" } }).trim();
const mount = (from, to, mode = "ro") => ["-v", `${from.replace(/\\/g, "/")}:${to}:${mode}`];

function createCertificates(folder, scenarios) {
  const openssl = (...args) => execFileSync("openssl", args, { cwd: folder, stdio: "ignore", env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
  const key = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes"];
  openssl("req", "-x509", ...key, "-days", "30", "-subj", "/CN=Fault lab", "-keyout", "ca.key", "-out", "ca.crt");
  openssl("req", "-x509", ...key, "-days", "30", "-subj", "/CN=self-signed.lab", "-keyout", "self-signed.key", "-out", "self-signed.crt");
  const signed = [["other-host", "other-host.lab"]];
  for (const { id, shop, dependencies = [] } of scenarios) {
    if (shop.tls) signed.push([`cert-shop-${id}`, `shop.${id}.lab`]);
    dependencies.forEach(({ tls }, n) => tls && signed.push([`cert-dep${n || ""}-${id}`, `dep${n || ""}.${id}.lab`]));
  }
  for (const [name, host] of signed) {
    openssl("req", ...key, "-subj", `/CN=${host}`, "-keyout", `${name}.key`, "-out", `${name}.csr`);
    fs.writeFileSync(path.join(folder, `${name}.ext`), `subjectAltName=DNS:${host}\n`);
    openssl("x509", "-req", "-in", `${name}.csr`, "-CA", "ca.crt", "-CAkey", "ca.key", "-CAcreateserial", "-days", "30", "-extfile", `${name}.ext`, "-out", `${name}.crt`);
  }
}

function record(ids, work) {
  const name = `sentinel-disposable-lab-${process.pid}`;
  const label = ["--label", "dev.sentinel.disposable=true", "--network", name];
  docker("network", "create", "--internal", name);
  try {
    docker("run", "-d", "--name", `${name}-postgres`, ...label, "--tmpfs", "/small:size=8m,uid=70,gid=70,mode=0700", "-e", `POSTGRES_PASSWORD=${PASSWORD}`, "postgres:16-alpine", "-c", "sentinel.disposable=on", "-c", "max_connections=400");
    docker("run", "-d", "--name", `${name}-redis`, ...label, "redis:7-alpine");
    while (spawnSync("docker", ["exec", `${name}-postgres`, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"]).status !== 0) execFileSync(process.execPath, ["-e", "setTimeout(() => {}, 500)"]);
    const { status } = spawnSync("docker", [
      "run", "--rm", "--init", "--name", name, ...label, "--ulimit", "nofile=65536", "--tmpfs", "/small:size=8m",
      ...mount(ROOT, "/repo"), ...mount(__dirname, "/app"), ...mount(work, "/work"), ...mount(RECORDINGS, "/recordings", "rw"),
      "-e", `LAB_POSTGRES=postgres://postgres:${PASSWORD}@${name}-postgres:5432/postgres`, "-e", `LAB_REDIS=redis://${name}-redis:6379`, "-e", "NODE_PATH=/repo/node_modules:/links",
      // npm links the workspace packages in a way that a container on Windows can't follow.
      "node:24-alpine", "sh", "-c", "mkdir -p /links/@sentinel && ln -s /repo/packages/shared /repo/packages/platform /links/@sentinel/ && exec node /app/src/recorder.js \"$@\"", "sh", ...ids,
    ], { stdio: "inherit", env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
    return status === 0;
  } finally {
    for (const container of [name, `${name}-postgres`, `${name}-redis`]) spawnSync("docker", ["rm", "-f", "-v", container], { stdio: "ignore" });
    docker("network", "rm", name);
  }
}

function main() {
  const scenarios = [...require("./scenarios/development"), ...require("./scenarios/held-out")];
  const wanted = process.argv.slice(2);
  const ids = scenarios.map(({ id }) => id).filter((id) => (wanted.length ? wanted.includes(id) : !fs.existsSync(path.join(RECORDINGS, `${id}.json`))));
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "sentinel-lab-"));
  let good = true;
  try {
    createCertificates(work, scenarios);
    // In groups, because every scenario runs up to three programs.
    for (let n = 0; n < ids.length; n += AT_ONCE) good = record(ids.slice(n, n + AT_ONCE), work) && good;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
  process.exit(good ? 0 : 1);
}

main();
