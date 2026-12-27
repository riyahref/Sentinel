import { CheckLimiter } from "../checkLimiter";

/** Starts checks that stay open until released, and records what is running. */
function harness(limits: { total: number; perAddress: number }) {
  const limiter = new CheckLimiter(limits);
  const running: string[] = [];
  const releases = new Map<string, () => void>();
  const start = (host: string, id: string) =>
    limiter.run([host], async () => {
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
  const { running, start, release } = harness({ total: 2, perAddress: 5 });
  ["a", "b", "c", "d"].forEach((id) => void start(id, id));
  expect(running).toEqual(["a", "b"]);
  await release("a");
  expect(running).toEqual(["b", "c"]);
});

it("holds back a busy host without holding back the others", async () => {
  const { running, start, release } = harness({ total: 10, perAddress: 2 });
  ["x1", "x2", "x3", "y1"].forEach((id) => void start(id[0], id));
  expect(running).toEqual(["x1", "x2", "y1"]);
  await release("y1");
  expect(running).toEqual(["x1", "x2"]);
  await release("x1");
  expect(running).toEqual(["x2", "x3"]);
});

it("frees the slot when a check fails, and passes the error on", async () => {
  const limiter = new CheckLimiter({ total: 1, perAddress: 1 });
  await expect(limiter.run(["a"], () => Promise.reject(new Error("failed")))).rejects.toThrow("failed");
  await expect(limiter.run(["a"], async () => "next")).resolves.toBe("next");
});

it("forgets waiting checks when it is cleared", async () => {
  const { limiter, running, start, release } = harness({ total: 1, perAddress: 1 });
  ["a", "b"].forEach((id) => void start(id, id));
  limiter.clear();
  await release("a");
  expect(running).toEqual([]);
});

it("counts a check for every address its name has", async () => {
  const limiter = new CheckLimiter({ total: 10, perAddress: 1 });
  let release!: () => void;
  void limiter.run(["1.1.1.1", "2.2.2.2"], () => new Promise<void>((resolve) => (release = resolve)));
  const started: string[] = [];
  void limiter.run(["2.2.2.2", "3.3.3.3"], async () => void started.push("shares one"));
  void limiter.run(["3.3.3.3"], async () => void started.push("shares none"));
  expect(started).toEqual(["shares none"]);
  release();
  await new Promise((resolve) => setImmediate(resolve));
  expect(started).toEqual(["shares none", "shares one"]);
});

it("knows how many more can start", async () => {
  const limiter = new CheckLimiter({ total: 3, perAddress: 1 });
  const never = () => new Promise<void>(() => {});
  void limiter.run(["a"], never);
  // Waits for its address, and takes no room from others meanwhile.
  void limiter.run(["a"], never);
  expect(limiter.free).toBe(2);
});
