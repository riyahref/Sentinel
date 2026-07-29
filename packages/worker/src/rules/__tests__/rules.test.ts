import { evaluateConsecutiveFailures } from "../consecutiveFailures";
import { evaluateLatencyP95Threshold } from "../latencyP95Threshold";
import { evaluateErrorRateThreshold } from "../errorRateThreshold";

describe("Pure Rule Evaluators Unit Tests", () => {
  describe("evaluateConsecutiveFailures", () => {
    // Normal case
    it("should return false when consecutive failures threshold is NOT reached (Normal Case - Passing)", () => {
      const recentChecks = [
        { success: false },
        { success: true },
        { success: false },
      ];
      const config = { count: 3 };
      const result = evaluateConsecutiveFailures(recentChecks, config);
      expect(result).toBe(false);
    });

    it("should return true when consecutive failures threshold IS reached (Normal Case - Breaching)", () => {
      const recentChecks = [
        { success: false },
        { success: false },
        { success: false },
        { success: true },
      ];
      const config = { count: 3 };
      const result = evaluateConsecutiveFailures(recentChecks, config);
      expect(result).toBe(true);
    });

    // Edge case
    it("should return false when total checks are fewer than required count (Edge Case)", () => {
      const recentChecks = [{ success: false }, { success: false }];
      const config = { count: 3 };
      const result = evaluateConsecutiveFailures(recentChecks, config);
      expect(result).toBe(false);
    });

    it("should return true when total checks equal count and all are failures (Edge Case - Exact Window)", () => {
      const recentChecks = [{ success: false }, { success: false }, { success: false }];
      const config = { count: 3 };
      const result = evaluateConsecutiveFailures(recentChecks, config);
      expect(result).toBe(true);
    });

    // Failure / Invalid input case
    it("should return false when config is null, undefined, or has non-positive count (Failure/Invalid Config Case)", () => {
      const recentChecks = [{ success: false }, { success: false }, { success: false }];
      expect(evaluateConsecutiveFailures(recentChecks, null as any)).toBe(false);
      expect(evaluateConsecutiveFailures(recentChecks, undefined as any)).toBe(false);
      expect(evaluateConsecutiveFailures(recentChecks, { count: 0 })).toBe(false);
      expect(evaluateConsecutiveFailures(recentChecks, { count: -1 })).toBe(false);
      expect(evaluateConsecutiveFailures(recentChecks, { count: "3" as any })).toBe(false);
    });
  });

  describe("evaluateLatencyP95Threshold", () => {
    // Normal case
    it("should return false when P95 latency is below threshold (Normal Case - Passing)", () => {
      const recentChecks = [
        { success: true, latencyMs: 100 },
        { success: true, latencyMs: 120 },
        { success: true, latencyMs: 110 },
        { success: true, latencyMs: 130 },
        { success: true, latencyMs: 105 },
      ];
      const config = { thresholdMs: 200, sampleWindow: 5 };
      const result = evaluateLatencyP95Threshold(recentChecks, config);
      expect(result).toBe(false);
    });

    it("should return true when P95 latency exceeds threshold (Normal Case - Breaching)", () => {
      const recentChecks = [
        { success: true, latencyMs: 100 },
        { success: true, latencyMs: 120 },
        { success: true, latencyMs: 250 },
        { success: true, latencyMs: 300 },
        { success: true, latencyMs: 105 },
      ];
      const config = { thresholdMs: 200, sampleWindow: 5 };
      const result = evaluateLatencyP95Threshold(recentChecks, config);
      expect(result).toBe(true);
    });

    // Edge case
    it("should handle empty checks or checks with missing/NaN latencies gracefully (Edge Case)", () => {
      expect(evaluateLatencyP95Threshold([], { thresholdMs: 200 })).toBe(false);
      const invalidChecks = [
        { success: true, latencyMs: undefined },
        { success: true, latencyMs: NaN },
      ];
      expect(evaluateLatencyP95Threshold(invalidChecks, { thresholdMs: 200 })).toBe(false);
    });

    // Failure / Invalid input case
    it("should return false when config is invalid or thresholdMs is non-positive (Failure/Invalid Config Case)", () => {
      const recentChecks = [{ success: true, latencyMs: 500 }];
      expect(evaluateLatencyP95Threshold(recentChecks, null as any)).toBe(false);
      expect(evaluateLatencyP95Threshold(recentChecks, { thresholdMs: 0 })).toBe(false);
      expect(evaluateLatencyP95Threshold(recentChecks, { thresholdMs: -100 })).toBe(false);
    });
  });

  describe("evaluateErrorRateThreshold", () => {
    // Normal case
    it("should return false when error count does not exceed maxErrors (Normal Case - Passing)", () => {
      const recentErrors = [{ occurredAt: new Date() }, { occurredAt: new Date() }];
      const config = { maxErrors: 5 };
      const result = evaluateErrorRateThreshold(recentErrors, config);
      expect(result).toBe(false);
    });

    it("should return true when error count exceeds maxErrors (Normal Case - Breaching)", () => {
      const recentErrors = Array(6).fill({ occurredAt: new Date() });
      const config = { maxErrors: 5 };
      const result = evaluateErrorRateThreshold(recentErrors, config);
      expect(result).toBe(true);
    });

    // Edge case
    it("should return false when error count exactly equals maxErrors (Edge Case)", () => {
      const recentErrors = Array(5).fill({ occurredAt: new Date() });
      const config = { maxErrors: 5 };
      const result = evaluateErrorRateThreshold(recentErrors, config);
      expect(result).toBe(false);
    });

    it("should return false for empty error list (Edge Case - Empty)", () => {
      expect(evaluateErrorRateThreshold([], { maxErrors: 0 })).toBe(false);
    });

    // Failure / Invalid input case
    it("should return false when config is invalid or maxErrors is negative (Failure/Invalid Config Case)", () => {
      const recentErrors = Array(10).fill({ occurredAt: new Date() });
      expect(evaluateErrorRateThreshold(recentErrors, null as any)).toBe(false);
      expect(evaluateErrorRateThreshold(recentErrors, { maxErrors: -1 })).toBe(false);
      expect(evaluateErrorRateThreshold(recentErrors, { maxErrors: "5" as any })).toBe(false);
    });
  });
});
