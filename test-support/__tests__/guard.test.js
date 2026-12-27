const guard = require("../guard");
const { DEFAULT_DATABASE_URL, DEFAULT_REDIS_URL } = require("../defaults");

describe("test database guard", () => {
  it("accepts the default disposable servers", () => {
    expect(() => guard.assertTestDatabaseUrl(DEFAULT_DATABASE_URL)).not.toThrow();
    expect(() => guard.assertTestRedisUrl(DEFAULT_REDIS_URL)).not.toThrow();
  });

  it.each([
    ["the development database", "postgres://postgres:pw@localhost:5432/sentinel"],
    ["another project's database", "postgres://postgres:pw@localhost:5432/ctms"],
    ["a name that only contains the pattern", "postgres://postgres:pw@localhost:5432/prod_sentinel_test"],
    ["a missing database name", "postgres://postgres:pw@localhost:5432/"],
    ["a remote host", "postgres://postgres:pw@db.example.com:5432/sentinel_test"],
    ["a host override", "postgres://postgres:pw@localhost:5432/sentinel_test?host=db.example.com"],
    ["another protocol", "mysql://postgres:pw@localhost:5432/sentinel_test"],
    ["text that isn't a URL", "sentinel_test"],
  ])("refuses %s", (_name, url) => {
    expect(() => guard.assertTestDatabaseUrl(url)).toThrow(/Refusing to run tests/);
  });

  it("never repeats the password", () => {
    expect.assertions(1);
    try {
      guard.assertTestDatabaseUrl("postgres://postgres:hunter2@db.example.com/sentinel_test");
    } catch (error) {
      expect(error.message).not.toContain("hunter2");
    }
  });

  it.each([
    ["the default user", "redis://localhost:6379"],
    ["a remote host", "redis://sentinel_test:pw@cache.example.com:6379"],
  ])("refuses Redis with %s", (_name, url) => {
    expect(() => guard.assertTestRedisUrl(url)).toThrow(/Refusing to run tests/);
  });

  it("requires the marker and version from the server itself", () => {
    expect(() => guard.assertPostgresServer({ marker: "on", versionNum: "160014" })).not.toThrow();
    expect(() => guard.assertPostgresServer({ marker: null, versionNum: "160014" })).toThrow(/not marked/);
    expect(() => guard.assertPostgresServer({ marker: "on", versionNum: "150004" })).toThrow(/not version 16/);
    expect(() => guard.assertRedisServer({ user: "sentinel_test", version: "7.4.1" })).not.toThrow();
    expect(() => guard.assertRedisServer({ user: "default", version: "7.4.1" })).toThrow(/not marked/);
    expect(() => guard.assertRedisServer({ user: "sentinel_test", version: "8.0.0" })).toThrow(/not version 7/);
  });
});
