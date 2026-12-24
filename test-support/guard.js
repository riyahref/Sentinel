"use strict";

/**
 * Refuses to run tests against anything that isn't clearly a disposable test server.
 *
 * Tests truncate tables and flush Redis, and other projects on a developer's machine may use the
 * default ports. A matching database name alone isn't proof, so the server itself must also carry a
 * marker that only scripts/test-infra.js sets.
 */

const DATABASE_NAME = /^sentinel_test(_[a-z0-9]+)*$/;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const REDIS_TEST_USER = "sentinel_test";

function refuse(reason) {
  return new Error(
    `Refusing to run tests: ${reason}. Start the disposable servers with "npm run test:infra:up".`
  );
}

function parseLoopbackUrl(value, kind, protocols) {
  let url;
  try {
    url = new URL(value);
  } catch {
    // The value may hold a password, so it is never repeated in the message.
    throw refuse(`the ${kind} URL is not valid`);
  }
  if (!protocols.includes(url.protocol)) {
    throw refuse(`the ${kind} URL has the wrong protocol`);
  }
  if (!LOOPBACK_HOSTS.has(url.hostname)) {
    throw refuse(`the ${kind} host is not this machine`);
  }
  // Drivers accept overrides such as ?host= that would bypass the checks above.
  if (url.search || url.hash) {
    throw refuse(`the ${kind} URL has query parameters`);
  }
  return url;
}

function assertTestDatabaseUrl(value) {
  const url = parseLoopbackUrl(value, "Postgres", ["postgres:", "postgresql:"]);
  if (!DATABASE_NAME.test(url.pathname.slice(1))) {
    throw refuse('the database name does not match "sentinel_test" or "sentinel_test_*"');
  }
  return url;
}

function assertTestRedisUrl(value) {
  const url = parseLoopbackUrl(value, "Redis", ["redis:"]);
  if (url.username !== REDIS_TEST_USER) {
    throw refuse(`the Redis user is not "${REDIS_TEST_USER}"`);
  }
  return url;
}

function assertPostgresServer({ marker, versionNum }) {
  if (marker !== "on") {
    throw refuse("the Postgres server is not marked as disposable");
  }
  if (Math.floor(Number(versionNum) / 10000) !== 16) {
    throw refuse("the Postgres server is not version 16");
  }
}

function assertRedisServer({ user, version }) {
  if (user !== REDIS_TEST_USER) {
    throw refuse("the Redis server is not marked as disposable");
  }
  if (!/^7\./.test(version || "")) {
    throw refuse("the Redis server is not version 7");
  }
}

module.exports = {
  assertTestDatabaseUrl,
  assertTestRedisUrl,
  assertPostgresServer,
  assertRedisServer,
};
