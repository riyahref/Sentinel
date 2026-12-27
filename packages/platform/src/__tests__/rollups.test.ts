import { LATENCY_BOUNDS_MS, estimatePercentile, latencySlot, singleLatency } from "../rollups";

const histogramOf = (values: number[]) =>
  values.map(singleLatency).reduce((sum, one) => sum.map((count, n) => count + one[n]), Array<number>(18).fill(0));

it.each([[0, 1], [10, 1], [11, 2], [25, 2], [30_000, 17], [30_001, 18], [900_000, 18]])("puts %i ms into slot %i", (latency, slot) => {
  expect(latencySlot(latency)).toBe(slot);
  expect(singleLatency(latency).indexOf(1)).toBe(slot - 1);
});

it("estimates percentiles within the slot of the exact one", () => {
  for (let round = 0; round < 300; round++) {
    const values = Array.from({ length: 1 + Math.floor(Math.random() * 200) }, () => Math.floor(Math.random() ** 4 * 40_000)).sort((a, b) => a - b);
    for (const share of [0.5, 0.95, 0.99]) {
      const exact = values[Math.ceil(share * values.length) - 1];
      const estimate = estimatePercentile(histogramOf(values), share, values.at(-1)!)!;
      const slot = latencySlot(exact);
      expect(estimate).toBeGreaterThanOrEqual(LATENCY_BOUNDS_MS[slot - 2] ?? 0);
      expect(estimate).toBeLessThanOrEqual(Math.min(values.at(-1)!, LATENCY_BOUNDS_MS[slot - 1] ?? Infinity));
    }
  }
});

it("knows no percentile without checks", () => {
  expect(estimatePercentile([], 0.95, 0)).toBeNull();
  expect(estimatePercentile(histogramOf([]), 0.95, 0)).toBeNull();
});
