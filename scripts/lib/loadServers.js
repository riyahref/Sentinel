"use strict";

/**
 * Throwaway Postgres and Redis for measurements, set up as in compose.production.yml: on disk, with fsync, and
 * with the same memory limits. The servers of test-infra.js keep everything in memory and would look too fast.
 */

const { execFileSync } = require("child_process");
const { randomBytes } = require("crypto");
const os = require("os");

const LABEL = "dev.sentinel.disposable=true";
const docker = (...args) =>
  execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024, env: { ...process.env, MSYS_NO_PATHCONV: "1" } }).trim();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(what, isDone, seconds = 60) {
  const deadline = Date.now() + seconds * 1000;
  while (!(await isDone())) {
    if (Date.now() > deadline) throw new Error(`Waited ${seconds}s for ${what}`);
    await sleep(200);
  }
}

/** Every name holds this number, so a run can only remove what it created. */
const run = `sentinel-load-${process.pid}`;

class Servers {
  constructor() {
    this.password = randomBytes(16).toString("hex");
    this.names = [];
    this.network = run;
  }

  async start({ redis = true } = {}) {
    docker("network", "create", "--label", LABEL, this.network);
    this.postgres = this.container("postgres", ["--memory", "1g", "-e", `POSTGRES_PASSWORD=${this.password}`, "-e", "POSTGRES_DB=sentinel_test_load", "-p", "127.0.0.1::5432", "postgres:16-alpine", "-c", "sentinel.disposable=on"]);
    if (redis) {
      this.redis = this.container("redis", ["--memory", "512m", "-p", "127.0.0.1::6379", "redis:7-alpine", "redis-server", "--requirepass", this.password, "--appendonly", "yes", "--maxmemory", "256mb", "--maxmemory-policy", "noeviction"]);
      this.redisUrl = `redis://:${this.password}@127.0.0.1:${this.port(this.redis, 6379)}`;
    }
    await until("Postgres", () => this.answers(this.postgres, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"));
    this.databaseUrl = `postgres://postgres:${this.password}@127.0.0.1:${this.port(this.postgres, 5432)}/sentinel_test_load`;
    /** For containers in the same network. */
    this.inside = { DATABASE_URL: `postgres://postgres:${this.password}@postgres:5432/sentinel_test_load`, REDIS_URL: `redis://:${this.password}@redis:6379` };
  }

  /** Uses the servers that an earlier run kept, by the prefix of their names. */
  attach(prefix) {
    this.network = prefix;
    [this.postgres, this.redis] = [`${prefix}-postgres`, `${prefix}-redis`];
    this.names = [this.postgres, this.redis];
    if (!this.names.every((name) => docker("inspect", "-f", '{{index .Config.Labels "dev.sentinel.disposable"}}', name) === "true")) throw new Error("Not a server of this test");
    this.password = /POSTGRES_PASSWORD=(\w+)/.exec(docker("inspect", "-f", "{{json .Config.Env}}", this.postgres))[1];
    this.databaseUrl = `postgres://postgres:${this.password}@127.0.0.1:${this.port(this.postgres, 5432)}/sentinel_test_load`;
    this.redisUrl = `redis://:${this.password}@127.0.0.1:${this.port(this.redis, 6379)}`;
  }

  /** The alias is the name without the prefix. */
  container(name, args, ...command) {
    const full = `${run}-${name}`;
    this.names.push(full);
    docker("run", "-d", "--name", full, "--label", LABEL, "--network", this.network, "--network-alias", name, ...args, ...command);
    return full;
  }

  answers(name, ...command) {
    try {
      docker("exec", name, ...command);
      return true;
    } catch {
      return false;
    }
  }

  port(name, inside) {
    return Number(docker("port", name, String(inside)).split(/\r?\n/)[0].split(":").at(-1));
  }

  remove(...names) {
    if (names.length > 0) docker("rm", "-f", "-v", ...names);
    this.names = this.names.filter((name) => !names.includes(name));
  }

  stop() {
    this.remove(...this.names);
    docker("network", "rm", this.network);
  }
}

/** Goes with every number that is reported. */
function describeMachine() {
  const [cpus, memory, version] = docker("info", "--format", "{{.NCPU}}|{{.MemTotal}}|{{.ServerVersion}}").split("|");
  return `${os.cpus()[0].model.trim()}, ${os.cpus().length} threads, ${Math.round(os.totalmem() / 2 ** 30)} GB, ${os.type()} ${os.release()}. ` +
    `Docker ${version} may use ${cpus} threads and ${(memory / 2 ** 30).toFixed(1)} GB. Postgres 16: default settings, 1 GB limit, fsync on. ` +
    `Redis 7: appendonly, fsync every second, 256 MB. Everything runs on this one machine`;
}

const percentile = (values, share) => [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * share) - 1)];

module.exports = { LABEL, Servers, describeMachine, docker, percentile, sleep, until };
