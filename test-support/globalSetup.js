"use strict";

const crypto = require("crypto");
const path = require("path");
const { Client } = require("pg");
const Redis = require("ioredis");
const guard = require("./guard");
const { DEFAULT_DATABASE_URL, DEFAULT_REDIS_URL } = require("./defaults");

// Each package gets its own database and Redis index, so packages can run in parallel. The AI worker stores
// nothing in Redis, so its shards share one.
const REDIS_INDEX = { platform: 0, api: 1, worker: 2, notifier: 3, collector: 4, "ai-worker": 15 };
const PACKAGE_SLOTS = 5;
const MAX_SHARD = 2;

async function prepareDatabase(baseUrl, name) {
  const url = new URL(baseUrl);
  url.pathname = "/postgres";
  const client = new Client({ connectionString: url.toString() });
  await client.connect();
  try {
    const { rows } = await client.query(
      "SELECT current_setting('sentinel.disposable', true) AS marker, current_setting('server_version_num') AS version"
    );
    guard.assertPostgresServer({ marker: rows[0].marker, versionNum: rows[0].version });
    // The name comes from the validated pattern and a fixed list, so it is safe to interpolate.
    await client.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await client.query(`CREATE DATABASE ${name}`);
  } finally {
    await client.end();
  }
  url.pathname = `/${name}`;
  return guard.assertTestDatabaseUrl(url.toString()).toString();
}

async function prepareRedis(baseUrl, index) {
  const url = new URL(baseUrl);
  url.pathname = `/${index}`;
  const redis = new Redis(url.toString(), { lazyConnect: true, retryStrategy: () => null });
  // Without a listener ioredis prints connection errors as well as rejecting connect().
  redis.on("error", () => {});
  try {
    await redis.connect();
    const info = await redis.info("server");
    guard.assertRedisServer({
      user: await redis.call("ACL", "WHOAMI"),
      version: /redis_version:(\S+)/.exec(info)?.[1],
    });
    await redis.flushdb();
  } finally {
    redis.disconnect();
  }
  return url.toString();
}

module.exports = async function globalSetup(_globalConfig, projectConfig) {
  // DATABASE_URL and REDIS_URL are ignored on purpose: they may point at a real installation.
  const databaseUrl = process.env.TEST_DATABASE_URL || DEFAULT_DATABASE_URL;
  const redisUrl = process.env.TEST_REDIS_URL || DEFAULT_REDIS_URL;
  // Could set the disposable marker from the client side.
  delete process.env.PGOPTIONS;
  const base = guard.assertTestDatabaseUrl(databaseUrl);
  guard.assertTestRedisUrl(redisUrl);

  const packageName = path.basename(projectConfig.rootDir);
  const redisIndex = REDIS_INDEX[packageName];
  if (redisIndex === undefined) {
    throw new Error(`No test Redis index is assigned to "${packageName}"`);
  }

  // TEST_SHARD lets parts of one suite run at the same time (jest --shard), each on its own data.
  const shard = Number(process.env.TEST_SHARD || 0);
  if (!Number.isInteger(shard) || shard < 0 || shard > MAX_SHARD) {
    throw new Error(`TEST_SHARD must be 0 to ${MAX_SHARD}`);
  }
  const databaseName = `${base.pathname.slice(1)}_${packageName.replace("-", "_")}${shard ? `_s${shard}` : ""}`;
  process.env.DATABASE_URL = await prepareDatabase(databaseUrl, databaseName);
  // Redis has 16 databases, which is what limits the number of shards.
  process.env.REDIS_URL = await prepareRedis(redisUrl, redisIndex < PACKAGE_SLOTS ? redisIndex + shard * PACKAGE_SLOTS : redisIndex);

  // Fresh for every run, so no test credential is ever a published value.
  process.env.JWT_SECRET = crypto.randomBytes(32).toString("hex");
  process.env.JWT_REFRESH_SECRET = crypto.randomBytes(32).toString("hex");
  process.env.SENTINEL_ADMIN_EMAIL = "admin@sentinel.test";
  process.env.SENTINEL_ADMIN_PASSWORD = crypto.randomBytes(16).toString("hex");
  process.env.PORT = "3000";
  delete process.env.SLACK_WEBHOOK_URL;
};
