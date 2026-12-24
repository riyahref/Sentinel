import { heldOut } from "./errorPairs/heldOut";
import { tuning } from "./errorPairs/tuning";

describe("Labelled error pairs", () => {
  const all = [...tuning, ...heldOut];

  it("are at least 100, with both labels in both sets", () => {
    expect(all.length).toBeGreaterThanOrEqual(100);
    for (const set of [tuning, heldOut]) {
      expect(set.filter(({ same }) => same).length).toBeGreaterThanOrEqual(20);
      expect(set.filter(({ same }) => !same).length).toBeGreaterThanOrEqual(20);
    }
  });

  it("have a name of their own, two different errors, and none of them is in both sets", () => {
    const contents = (pairs: typeof all) => pairs.map(({ a, b }) => JSON.stringify([a, b]));
    expect(new Set(all.map(({ name }) => name)).size).toBe(all.length);
    expect(contents(heldOut).filter((pair) => contents(tuning).includes(pair))).toEqual([]);
    for (const { name, a, b } of all) expect([name, JSON.stringify(a) === JSON.stringify(b)]).toEqual([name, false]);
  });
});
