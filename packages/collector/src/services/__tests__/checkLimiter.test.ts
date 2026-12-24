import { CheckLimiter } from "../checkLimiter";

/** Starts checks that stay open until released, and records what is running. */
function harness(limits: { total: number; perHost: number }) {
  const limiter = new CheckLimiter(limits);
  const running: string[] = [];
  const releases = new Map<string, () => void>();
  const start = (host: string, id: string) =>
    limiter.run(host, async () => {
      running.push(id);
      await new Promise<void>((resolve) => releases.set(id, resolve));
      running.splice(running.indexOf(id), 1);
    });
  const release = async (id: string) => {
    releases.get(id)!();
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { limiter, running, start, release };
}

it("runs at most the total number at once and starts the next when one ends", async () => {
  const { running, start, release } = harness({ total: 2, perHost: 5 });
  ["a", "b", "c", "d"].forEach((id) => void start(id, id));
  expect(running).toEqual(["a", "b"]);
  await release("a");
  expect(running).toEqual(["b", "c"]);
});

it("holds back a busy host without holding back the others", async () => {
  const { running, start, release } = harness({ total: 10, perHost: 2 });
  ["x1", "x2", "x3", "y1"].forEach((id) => void start(id[0], id));
  expect(running).toEqual(["x1", "x2", "y1"]);
  await release("y1");
  expect(running).toEqual(["x1", "x2"]);
  await release("x1");
  expect(running).toEqual(["x2", "x3"]);
});

it("frees the slot when a check fails, and passes the error on", async () => {
  const limiter = new CheckLimiter({ total: 1, perHost: 1 });
  await expect(limiter.run("a", () => Promise.reject(new Error("failed")))).rejects.toThrow("failed");
  await expect(limiter.run("a", async () => "next")).resolves.toBe("next");
});

it("forgets waiting checks when it is cleared", async () => {
  const { limiter, running, start, release } = harness({ total: 1, perHost: 1 });
  ["a", "b"].forEach((id) => void start(id, id));
  limiter.clear();
  await release("a");
  expect(running).toEqual([]);
});
