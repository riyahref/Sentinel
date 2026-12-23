"use strict";

// Published only on 127.0.0.1, and only for throwaway containers. Not credentials for anything real.
const POSTGRES_PORT = 55432;
const REDIS_PORT = 56379;

module.exports = {
  POSTGRES_PORT,
  REDIS_PORT,
  DEFAULT_DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${POSTGRES_PORT}/sentinel_test`,
  DEFAULT_REDIS_URL: `redis://sentinel_test:disposable@127.0.0.1:${REDIS_PORT}`,
};
