"use strict";

/**
 * Starts and removes the throwaway Postgres 16 and Redis 7 used by the tests.
 * Usage: node scripts/test-infra.js up|down
 *
 * Both servers carry the markers that test-support/guard.js requires and keep data in memory only.
 */

const { execFileSync } = require("child_process");
const { POSTGRES_PORT, REDIS_PORT } = require("../test-support/defaults");

const LABEL = "dev.sentinel.disposable=true";
const POSTGRES = "sentinel-disposable-test-postgres";
const REDIS = "sentinel-disposable-test-redis";

function docker(...args) {
  return execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** Only containers with both our label and one of our names are ever removed. */
function ours() {
  return docker("ps", "-a", "--filter", `label=${LABEL}`, "--format", "{{.Names}}")
    .split(/\r?\n/)
    .filter((name) => name === POSTGRES || name === REDIS);
}

function down() {
  const names = ours();
  if (names.length > 0) {
    docker("rm", "-f", "-v", ...names);
  }
}

function isReady(name, ...command) {
  try {
    docker("exec", name, ...command);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(name, ...command) {
  const deadline = Date.now() + 60_000;
  while (!isReady(name, ...command)) {
    if (Date.now() > deadline) {
      throw new Error(`${name} did not become ready within 60s`);
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
}

async function up() {
  down();
  docker(
    "run", "-d", "--name", POSTGRES, "--label", LABEL,
    "--tmpfs", "/var/lib/postgresql/data",
    "-e", "POSTGRES_PASSWORD=postgres",
    "-p", `127.0.0.1:${POSTGRES_PORT}:5432`,
    "postgres:16-alpine",
    "-c", "sentinel.disposable=on",
    "-c", "fsync=off",
    "-c", "max_connections=200"
  );
  docker(
    "run", "-d", "--name", REDIS, "--label", LABEL,
    "-p", `127.0.0.1:${REDIS_PORT}:6379`,
    "redis:7-alpine",
    "redis-server", "--save", "", "--appendonly", "no",
    "--user", "sentinel_test", "on", ">disposable", "~*", "&*", "+@all"
  );
  await Promise.all([
    // Over TCP, because the image's setup phase answers on the Unix socket only.
    waitFor(POSTGRES, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"),
    waitFor(REDIS, "redis-cli", "ping"),
  ]);
  console.log(`Disposable Postgres on 127.0.0.1:${POSTGRES_PORT} and Redis on 127.0.0.1:${REDIS_PORT} are ready.`);
}

const command = process.argv[2];
if (command === "up") {
  up().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
} else if (command === "down") {
  down();
} else {
  console.error("Usage: node scripts/test-infra.js up|down");
  process.exit(1);
}
