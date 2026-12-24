import { advanceRecovery, assessConsecutiveFailures, assessLatency, evaluateLatencyP95Threshold } from "..";

const ok = { success: true, latencyMs: 10 };
const slow = { success: true, latencyMs: 900 };
const failed = { success: false, latencyMs: 5000 };

it("consecutive failures: healthy only when the newest check succeeded", () => {
  expect(assessConsecutiveFailures([failed, failed], { count: 2 })).toBe("breached");
  expect(assessConsecutiveFailures([failed, ok], { count: 2 })).toBe("unclear");
  expect(assessConsecutiveFailures([ok, failed], { count: 2 })).toBe("healthy");
  expect(assessConsecutiveFailures([], { count: 2 })).toBe("unclear");
});

it("latency: needs a full window of successful checks", () => {
  const config = { thresholdMs: 100, sampleWindow: 3 };
  expect(assessLatency([slow, slow], config)).toBe("unclear");
  expect(assessLatency([slow, slow, slow], config)).toBe("breached");
  expect(assessLatency([ok, ok, ok], config)).toBe("healthy");
  expect(evaluateLatencyP95Threshold([failed, failed, failed], config)).toBe(false);
  expect(evaluateLatencyP95Threshold([failed, slow, failed, slow, slow], config)).toBe(true);
});

it("recovery: only something newer counts, and anything but healthy starts over", () => {
  const [t1, t2, t3] = [1000, 2000, 3000].map((ms) => new Date(ms));
  const progress = { healthy_streak: 1, last_evaluated_check_at: t2 };
  expect(advanceRecovery(progress, "healthy", t3)).toEqual({ healthy_streak: 2, last_evaluated_check_at: t3 });
  expect(advanceRecovery(progress, "healthy", t2)).toBeNull();
  expect(advanceRecovery(progress, "breached", t1)).toBeNull();
  expect(advanceRecovery(progress, "breached", t3)).toEqual({ healthy_streak: 0, last_evaluated_check_at: t3 });
  expect(advanceRecovery(progress, "unclear", t3)).toEqual({ healthy_streak: 0, last_evaluated_check_at: t3 });
  expect(advanceRecovery(progress, "healthy", t3, 5000)).toBeNull();
  // Incidents from before this version have no time yet.
  expect(advanceRecovery({ healthy_streak: 0, last_evaluated_check_at: null }, "healthy", t1)).toEqual({
    healthy_streak: 1, last_evaluated_check_at: t1,
  });
});
