import path from "path";
import { Pool } from "pg";
import pino from "pino";
import { runMigrations } from "../../../api/src/db/migrate";
import { Job, JobOutcome, JobRunner, JobRunnerOptions, NewJob, enqueueJob, retryDelayMs, withTransaction } from "..";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const QUEUE = "test";

let stop: AbortController;
let running: Promise<void>[];

beforeAll(() => runMigrations(pool, path.resolve(__dirname, "../../../api/src/db/migrations")));

beforeEach(async () => {
  await pool.query("TRUNCATE jobs");
  stop = new AbortController();
  running = [];
});

afterEach(async () => {
  stop.abort();
  await Promise.all(running);
});

afterAll(() => pool.end());

function start(handle: JobRunnerOptions["handle"], options: Partial<JobRunnerOptions> = {}, signal = stop.signal): Promise<void> {
  const runner = new JobRunner({
    pool, queue: QUEUE, handle, logger: pino({ level: "silent" }), leaseMs: 600, pollMs: { busy: 10, idle: 10 },
    retryDelayMs: () => 20, ...options,
  });
  const done = runner.run(signal);
  running.push(done);
  return done;
}

const add = (change: Partial<NewJob> = {}) => enqueueJob(pool, { queue: QUEUE, payload: { n: 1 }, ...change });
const all = (outcome: JobOutcome) => async (jobs: Job[]) => jobs.map(() => outcome);
const jobs = async () => (await pool.query("SELECT * FROM jobs ORDER BY created_at, id")).rows;

async function until(condition: () => boolean | Promise<boolean>, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`Timed out. Jobs: ${JSON.stringify(await jobs())}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
const statusIs = (status: string) => async () => (await jobs()).every((job) => job.status === status);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("Creating jobs", () => {
  it("creates one job per key", async () => {
    expect(await add({ dedupeKey: "a" })).toBe(true);
    expect(await add({ dedupeKey: "a" })).toBe(false);
    expect(await add({ dedupeKey: "b" })).toBe(true);
    expect(await jobs()).toHaveLength(2);
  });

  it("creates none when its cause is rolled back", async () => {
    await expect(
      withTransaction(pool, async (db) => {
        await enqueueJob(db, { queue: QUEUE, payload: {} });
        throw new Error("rolled back");
      })
    ).rejects.toThrow("rolled back");
    expect(await jobs()).toEqual([]);
  });
});

describe("Waiting between attempts", () => {
  const total = (random: number) => [1, 2, 3, 4, 5, 6, 7].reduce((sum, attempt) => sum + retryDelayMs(attempt, () => random), 0);

  it("spreads 8 attempts over 31 to 64 minutes", () => {
    expect(total(0) / 60_000).toBeCloseTo(31.75);
    expect(total(1) / 60_000).toBeCloseTo(63.5);
  });

  it("starts at 15 to 30 seconds and never exceeds an hour", () => {
    expect([retryDelayMs(1, () => 0), retryDelayMs(1, () => 1)]).toEqual([15_000, 30_000]);
    expect(retryDelayMs(30, () => 1)).toBe(3_600_000);
  });
});

describe("Running jobs", () => {
  it("runs a job once and records that it is done", async () => {
    await add();
    const seen: Job[] = [];
    start(async (group) => {
      seen.push(...group);
      return [{ status: "done" }];
    });
    await until(statusIs("done"));
    expect(seen).toEqual([expect.objectContaining({ payload: { n: 1 }, attempts: 1, maxAttempts: 8 })]);
    expect((await jobs())[0]).toMatchObject({ lease_token: null, finished_at: expect.any(Date) });
  });

  it("leaves other queues alone", async () => {
    await add({ queue: "other" });
    start(all({ status: "done" }));
    await sleep(100);
    expect((await jobs())[0].status).toBe("queued");
  });

  it("two runners never get the same job", async () => {
    for (let n = 0; n < 60; n++) await add({ payload: { n } });
    const seen: unknown[] = [];
    const handle = async (group: Job[]): Promise<JobOutcome[]> => {
      seen.push(...group.map((job) => job.payload.n));
      return group.map(() => ({ status: "done" }));
    };
    start(handle);
    start(handle);
    await until(statusIs("done"));
    expect(seen.length).toBe(60);
    expect(new Set(seen).size).toBe(60);
  });

  it("tries again after a failure, whether reported or thrown", async () => {
    await add();
    const errors: Array<string | null> = [];
    let attempt = 0;
    start(
      async () => {
        attempt++;
        if (attempt === 1) return [{ status: "retry", error: "busy" }];
        if (attempt === 2) throw new Error("crashed");
        return [{ status: "done" }];
      },
      { onSettled: async (_db, _job, { error }) => void errors.push(error) }
    );
    await until(statusIs("done"));
    expect(errors).toEqual(["busy", "crashed", null]);
    expect((await jobs())[0]).toMatchObject({ attempts: 3, last_error: "crashed" });
  });

  it("gives up after the last attempt, or at once when repeating can't help", async () => {
    await add({ maxAttempts: 3, payload: { kind: "retry" } });
    await add({ payload: { kind: "failed" } });
    const settled: string[] = [];
    start(async ([job]) => [{ status: job.payload.kind as "retry" | "failed", error: "refused" }], {
      onSettled: async (_db, job, { status }) => void settled.push(`${job.payload.kind} ${status}`),
    });
    await until(statusIs("dead"));
    expect(settled.sort()).toEqual(["failed dead", "retry dead", "retry queued", "retry queued"]);
    expect((await jobs()).map((job) => job.attempts).sort()).toEqual([1, 3]);
  });

  it("waits at least as long as asked, and longer when the backoff is longer", async () => {
    await add({ payload: { minDelayMs: 90_000 } });
    await add({ payload: { minDelayMs: 1 } });
    start(async ([job]) => [{ status: "retry", error: "slow down", minDelayMs: job.payload.minDelayMs as number }], {
      retryDelayMs: () => 30_000,
    });
    await until(async () => (await jobs()).every((job) => job.last_error));
    const waits = (await jobs()).map((job) => (job.run_at - Date.now()) / 1000);
    expect(waits[0]).toBeGreaterThan(85);
    expect(waits[1]).toBeGreaterThan(25);
    expect(waits[1]).toBeLessThan(31);
  });

  it("a postponed job keeps its attempts", async () => {
    await add({ maxAttempts: 1 });
    let calls = 0;
    start(async () => [++calls < 4 ? { status: "postponed", delayMs: 5 } : { status: "done" }]);
    await until(statusIs("done"));
    expect((await jobs())[0].attempts).toBe(1);
  });

  it("handles the jobs that a plan puts together as one, and returns the rest", async () => {
    for (let n = 0; n < 5; n++) await add({ payload: { n } });
    const groups: number[] = [];
    let postponedOnce = false;
    start(
      async (group) => {
        groups.push(group.length);
        return group.map(() => ({ status: "done" }));
      },
      {
        plan: (claimed) => {
          if (postponedOnce) return { groups: [claimed] };
          postponedOnce = true;
          return { groups: [claimed.slice(0, 3)], postponed: { jobs: claimed.slice(3), delayMs: 50 } };
        },
      }
    );
    await until(statusIs("done"));
    expect(groups).toEqual([3, 2]);
  });
});

describe("Leases", () => {
  it("an owner whose lease expired can't finish the job", async () => {
    await add();
    let release!: () => void;
    const paused = new Promise<void>((resolve) => (release = resolve));
    const settled: string[] = [];
    const first = new AbortController();
    const stalled = start(
      async () => {
        await paused;
        return [{ status: "failed", error: "from the first owner" }];
      },
      { onSettled: async () => void settled.push("first") },
      first.signal
    );
    await until(statusIs("running"));
    // A paused process renews nothing.
    jest.spyOn(JobRunner.prototype as any, "renew").mockResolvedValue(undefined);
    start(all({ status: "done" }), { onSettled: async (_db, _job, { status }) => void settled.push(`second ${status}`) });
    await until(statusIs("done"));
    jest.restoreAllMocks();
    first.abort();
    release();
    await stalled;
    expect((await jobs())[0]).toMatchObject({ status: "done", attempts: 2 });
    expect(settled).toEqual(["second queued", "second done"]);
  });

  it("keeps a job that takes longer than its lease", async () => {
    await add();
    let calls = 0;
    const slow = async (): Promise<JobOutcome[]> => {
      calls++;
      await sleep(1500);
      return [{ status: "done" }];
    };
    start(slow);
    start(slow);
    await until(statusIs("done"));
    expect(calls).toBe(1);
  });

  it("a job whose process died on its last attempt is dead, and that is reported", async () => {
    await add({ maxAttempts: 1 });
    await pool.query(
      "UPDATE jobs SET status = 'running', attempts = 1, lease_token = gen_random_uuid(), lease_expires_at = now() - interval '1 second'"
    );
    const settled: unknown[] = [];
    start(all({ status: "done" }), { onSettled: async (_db, _job, result) => void settled.push(result) });
    await until(statusIs("dead"));
    expect(settled).toEqual([{ status: "dead", error: "The process stopped while working on it" }]);
  });

  it("stopping finishes the job in progress and returns the others", async () => {
    for (let n = 0; n < 3; n++) await add({ payload: { n } });
    let calls = 0;
    const done = start(
      async () => {
        calls++;
        stop.abort();
        await sleep(100);
        return [{ status: "done" }];
      },
      { concurrency: 1 }
    );
    await done;
    expect(calls).toBe(1);
    expect((await jobs()).map(({ status, attempts }) => `${status} ${attempts}`).sort()).toEqual(["done 1", "queued 0", "queued 0"]);
  });

  it("stores the result after the database was away", async () => {
    await add();
    let down = true;
    const own = new Pool({ connectionString: process.env.DATABASE_URL });
    const real = own.connect.bind(own);
    start(async () => {
      // pool.query() calls connect() with a callback, everything else uses the promise.
      const fake = (callback?: (error: Error) => void) => {
        if (!down) return callback ? real(callback as never) : real();
        const error = Object.assign(new Error("down"), { code: "ECONNREFUSED" });
        return callback ? callback(error) : Promise.reject(error);
      };
      jest.spyOn(own, "connect").mockImplementation(fake as never);
      setTimeout(() => (down = false), 700);
      return [{ status: "done" }];
    }, { pool: own });
    await sleep(500);
    expect(await statusIs("running")()).toBe(true);
    await until(statusIs("done"));
    expect((await jobs())[0].attempts).toBe(1);
    stop.abort();
    await Promise.all(running);
    await own.end();
  });
});
