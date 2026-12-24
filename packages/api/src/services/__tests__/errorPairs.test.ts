import { firstHeldOut } from "./errorPairs/firstHeldOut";
import { heldOut } from "./errorPairs/heldOut";
import { secondHeldOut } from "./errorPairs/secondHeldOut";
import { tuning } from "./errorPairs/tuning";

describe("Labelled error pairs", () => {
  const learned = [...tuning, ...firstHeldOut, ...secondHeldOut];
  const all = [...learned, ...heldOut];

  it("are at least 100, with at least 75 held out and both labels in every set", () => {
    expect(all.length).toBeGreaterThanOrEqual(100);
    expect(heldOut.length).toBeGreaterThanOrEqual(75);
    for (const set of [tuning, firstHeldOut, secondHeldOut, heldOut]) {
      expect(set.filter(({ same }) => same).length).toBeGreaterThanOrEqual(20);
      expect(set.filter(({ same }) => !same).length).toBeGreaterThanOrEqual(20);
    }
  });

  it("have a name of their own, two different errors, and none of them is in both sets", () => {
    const contents = (pairs: typeof all) => pairs.map(({ a, b }) => JSON.stringify([a, b]));
    expect(new Set(all.map(({ name }) => name)).size).toBe(all.length);
    expect(contents(heldOut).filter((pair) => contents(learned).includes(pair))).toEqual([]);
    for (const { name, a, b } of all) expect([name, JSON.stringify(a) === JSON.stringify(b)]).toEqual([name, false]);
  });
});
