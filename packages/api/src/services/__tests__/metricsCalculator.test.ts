import { calculateCoverage, calculateUptimePercentage, determineStatus } from "../metricsCalculator";

// Latency percentiles are calculated in SQL and tested in src/__tests__/uptime.test.ts.

describe("calculateUptimePercentage", () => {
  it.each([
    ["all successful", 3, 3, 100],
    ["mixed", 4, 3, 75],
    ["all failed", 2, 0, 0],
    ["rounded to two decimals", 3, 2, 66.67],
    ["E5", 2879, 500, 17.37],
  ])("%s", (_name, total, ok, expected) => {
    expect(calculateUptimePercentage({ total, ok })).toBe(expected);
  });

  it("is null without checks, not 100", () => {
    expect(calculateUptimePercentage({ total: 0, ok: 0 })).toBeNull();
  });
});

describe("calculateCoverage", () => {
  const base = { total: 10, intervalSeconds: 60, windowSeconds: 86_400, ageSeconds: 1200 };

  it.each([
    ["counts from creation for a young service", {}, 0.5],
    ["uses the full window for an old service", { total: 720, ageSeconds: 999_999 }, 0.5],
    ["is capped at 1", { total: 100 }, 1],
    ["is 0 without checks", { total: 0 }, 0],
    ["is 0 without checks for a service created just now", { total: 0, ageSeconds: 0 }, 0],
    ["survives a service created just now", { total: 1, ageSeconds: 0 }, 1],
  ])("%s", (_name, change, expected) => {
    expect(calculateCoverage({ ...base, ...change })).toBe(expected);
  });
});

describe("determineStatus", () => {
  const good = { success: true, latency_ms: 100 };

  it.each([
    ["UNKNOWN", { latestCheck: null, isStale: true }],
    ["UNKNOWN", { isStale: true }],
    ["UNKNOWN", { latestCheck: { success: false, latency_ms: 5 }, isStale: true }],
    ["DOWN", { latestCheck: { success: false, latency_ms: 5 }, hasOpenIncident: true }],
    ["DEGRADED", { hasOpenIncident: true }],
    ["DEGRADED", { latestCheck: { success: true, latency_ms: 1001 } }],
    ["UP", { latestCheck: { success: true, latency_ms: 1000 } }],
    ["UP", {}],
  ])("%s for %j", (expected, change) => {
    expect(determineStatus({ latestCheck: good, isStale: false, hasOpenIncident: false, ...change })).toBe(expected);
  });
});
