import { calculateUptimePercentage, calculateLatencyPercentiles } from "../metricsCalculator";

describe("metricsCalculator Pure Functions", () => {
  describe("calculateUptimePercentage", () => {
    // Normal case
    it("should return 100% when all checks succeeded (Normal Case - All Success)", () => {
      const checks = [{ success: true }, { success: true }, { success: true }];
      expect(calculateUptimePercentage(checks)).toBe(100);
    });

    it("should calculate correct percentage for mixed check results (Normal Case - Mixed)", () => {
      const checks = [
        { success: true },
        { success: true },
        { success: true },
        { success: false },
      ];
      expect(calculateUptimePercentage(checks)).toBe(75);
    });

    // Edge case
    it("should return 100% for empty check list (Edge Case - Empty)", () => {
      expect(calculateUptimePercentage([])).toBe(100);
    });

    it("should return 0% when all checks failed (Edge Case - All Failure)", () => {
      const checks = [{ success: false }, { success: false }];
      expect(calculateUptimePercentage(checks)).toBe(0);
    });

    it("should round percentage to 2 decimal places (Edge Case - Fractional)", () => {
      const checks = [{ success: true }, { success: true }, { success: false }];
      // 2/3 = 66.66666... -> rounded to 66.67
      expect(calculateUptimePercentage(checks)).toBe(66.67);
    });

    // Failure / Invalid input case
    it("should return 100% gracefully when checks array is null or undefined (Failure/Null Input Case)", () => {
      expect(calculateUptimePercentage(null as any)).toBe(100);
      expect(calculateUptimePercentage(undefined as any)).toBe(100);
    });
  });

  describe("calculateLatencyPercentiles", () => {
    // Normal case
    it("should accurately calculate p50, p95, p99 for a sorted range of latencies (Normal Case)", () => {
      // 100 checks with latencies 1ms to 100ms
      const checks = Array.from({ length: 100 }, (_, i) => ({
        success: true,
        latency_ms: i + 1,
      }));

      const percentiles = calculateLatencyPercentiles(checks);
      expect(percentiles.p50).toBe(50);
      expect(percentiles.p95).toBe(95);
      expect(percentiles.p99).toBe(99);
    });

    // Edge case
    it("should handle single check item (Edge Case - Single Check)", () => {
      const checks = [{ success: true, latency_ms: 120 }];
      const percentiles = calculateLatencyPercentiles(checks);
      expect(percentiles).toEqual({ p50: 120, p95: 120, p99: 120 });
    });

    it("should filter out checks with null, undefined, or NaN latencies (Edge Case - Invalid Latency Values)", () => {
      const checks = [
        { success: true, latency_ms: 50 },
        { success: false, latency_ms: null },
        { success: false, latency_ms: undefined },
        { success: false, latency_ms: NaN },
        { success: true, latency_ms: 150 },
      ];
      const percentiles = calculateLatencyPercentiles(checks);
      expect(percentiles.p50).toBe(50);
      expect(percentiles.p95).toBe(150);
      expect(percentiles.p99).toBe(150);
    });

    // Failure / Invalid input case
    it("should return zeros for all percentiles when check list is empty or contains no valid latencies (Failure/Empty Input Case)", () => {
      expect(calculateLatencyPercentiles([])).toEqual({ p50: 0, p95: 0, p99: 0 });
      expect(calculateLatencyPercentiles(null as any)).toEqual({ p50: 0, p95: 0, p99: 0 });
      expect(calculateLatencyPercentiles(undefined as any)).toEqual({ p50: 0, p95: 0, p99: 0 });
      expect(calculateLatencyPercentiles([{ success: false }])).toEqual({ p50: 0, p95: 0, p99: 0 });
    });
  });
});
