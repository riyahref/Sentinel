import type { Pool } from "pg";
import type { Logger } from "pino";
import { Queryable, isTransientDatabaseError, withTransaction } from "./database";
import { describeError } from "./streamConsumer";
import { pause } from "./time";

const FIRST_RETRY_MS = 30_000;
const LONGEST_RETRY_MS = 60 * 60 * 1000;

export interface NewJob {
  queue: string;
  /** Record IDs, not data or secrets: data is read when the job runs. */
  payload: Record<string, unknown>;
  /** A second job with the same key in the same queue is not created. */
  dedupeKey?: string;
  maxAttempts?: number;
  /** Not started before this has passed. */
  delayMs?: number;
}

/** Takes the transaction of whatever caused the job, so neither exists without the other. Returns false for a duplicate. */
export async function enqueueJob(db: Queryable, { queue, payload, dedupeKey, maxAttempts = 8, delayMs = 0 }: NewJob): Promise<boolean> {
  const { rowCount } = await db.query(
    `INSERT INTO jobs (queue, dedupe_key, payload, max_attempts, run_at) VALUES ($1, $2, $3, $4, now() + $5 * interval '1 millisecond')
     ON CONFLICT (queue, dedupe_key) DO NOTHING`,
    [queue, dedupeKey ?? null, JSON.stringify(payload), maxAttempts, delayMs]
  );
  return rowCount === 1;
}

/** Half of the wait is fixed, so 8 attempts always span at least 30 minutes. The rest is random, against retry storms. */
export function retryDelayMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(FIRST_RETRY_MS * 2 ** (attempt - 1), LONGEST_RETRY_MS);
  return Math.round(base / 2 + (random() * base) / 2);
}

export interface Job {
  id: string;
  payload: Record<string, unknown>;
  /** The current one included. */
  attempts: number;
  maxAttempts: number;
}

export type JobOutcome =
  | { status: "done" }
  /** Tried again later, unless this was the last attempt. `minDelayMs` can only make the wait longer. */
  | { status: "retry"; error: string; minDelayMs?: number }
  /** Repeating it can't help. */
  | { status: "failed"; error: string }
  /** It wasn't its turn yet. Doesn't count as an attempt. */
  | { status: "postponed"; delayMs: number };

export interface SettledJob {
  status: "done" | "queued" | "dead";
  error: string | null;
}

export interface JobRunnerOptions {
  pool: Pool;
  queue: string;
  /** Works on one group from `plan` and returns an outcome for each of its jobs, in order. */
  handle(jobs: Job[]): Promise<JobOutcome[]>;
  /** Decides which of the claimed jobs belong together. By default each job is handled alone. */
  plan?(jobs: Job[]): { groups: Job[][]; postponed?: { jobs: Job[]; delayMs: number } };
  /** Runs in the transaction that stores the outcome, also for a job whose process died. */
  onSettled?(db: Queryable, job: Job, result: SettledJob): Promise<void>;
  logger: Logger;
  batchSize?: number;
  concurrency?: number;
  leaseMs?: number;
  pollMs?: { busy: number; idle: number };
  retryDelayMs?(attempt: number): number;
}

interface HeldJob extends Job {
  leaseToken: string;
}

const JOB_COLUMNS = `jobs.id, jobs.payload, jobs.attempts, jobs.max_attempts AS "maxAttempts", jobs.lease_token AS "leaseToken"`;
const POLLS_BEFORE_IDLE = 10;

/**
 * Works through one queue. Every claimed job has a lease with its own token. A process that stalls
 * past its lease can't overwrite what the next owner did, because its token no longer matches.
 */
export class JobRunner {
  private readonly held = new Map<string, HeldJob>();
  private readonly leaseMs: number;
  private readonly delayFor: (attempt: number) => number;
  private nextSweepAt = 0;

  constructor(private readonly options: JobRunnerOptions) {
    this.leaseMs = options.leaseMs ?? 60_000;
    this.delayFor = options.retryDelayMs ?? retryDelayMs;
  }

  /** Resolves after the signal aborts and the jobs in progress are finished. */
  async run(signal: AbortSignal): Promise<void> {
    const { logger, pollMs = { busy: 1000, idle: 5000 } } = this.options;
    const renewal = setInterval(() => void this.renew(), this.leaseMs / 3);
    let emptyPolls = 0;
    try {
      while (!signal.aborted) {
        try {
          if (Date.now() >= this.nextSweepAt) {
            this.nextSweepAt = Date.now() + this.leaseMs / 6;
            await this.releaseExpired();
          }
          const jobs = await this.claim();
          if (jobs.length > 0) {
            emptyPolls = 0;
            await this.work(jobs, signal);
            continue;
          }
          emptyPolls++;
        } catch (error) {
          logger.error({ queue: this.options.queue, error: describeError(error) }, "The job queue is unavailable");
        }
        await pause(emptyPolls > POLLS_BEFORE_IDLE ? pollMs.idle : pollMs.busy, signal);
      }
    } finally {
      clearInterval(renewal);
    }
  }

  private async claim(): Promise<HeldJob[]> {
    const { pool, queue, batchSize = 10 } = this.options;
    const { rows } = await pool.query<HeldJob>(
      `WITH due AS (
         SELECT id FROM jobs WHERE queue = $1 AND status = 'queued' AND run_at <= now()
         ORDER BY run_at FOR UPDATE SKIP LOCKED LIMIT $2
       )
       UPDATE jobs SET status = 'running', attempts = attempts + 1, lease_token = gen_random_uuid(),
                       lease_expires_at = now() + $3 * interval '1 millisecond'
       FROM due WHERE jobs.id = due.id RETURNING ${JOB_COLUMNS}, jobs.run_at`,
      [queue, batchSize, this.leaseMs]
    );
    // UPDATE returns rows in any order.
    rows.sort((a, b) => Number((a as { run_at?: Date }).run_at) - Number((b as { run_at?: Date }).run_at));
    rows.forEach((job) => this.held.set(job.id, job));
    return rows;
  }

  private async work(jobs: HeldJob[], signal: AbortSignal): Promise<void> {
    const { plan, concurrency = 5 } = this.options;
    const { groups, postponed } = plan?.(jobs) ?? { groups: jobs.map((job) => [job]) };
    const waiting = [...groups];
    const next = async (): Promise<void> => {
      for (let group = waiting.shift(); group; group = waiting.shift()) {
        // Not started yet, so another process can have them.
        const outcomes = signal.aborted
          ? group.map((): JobOutcome => ({ status: "postponed", delayMs: 0 }))
          : await this.handle(group);
        await Promise.all(group.map((job, i) => this.settle(job as HeldJob, outcomes[i], signal)));
      }
    };
    await Promise.all([
      ...(postponed?.jobs ?? []).map((job) =>
        this.settle(job as HeldJob, { status: "postponed", delayMs: postponed!.delayMs }, signal)
      ),
      ...Array.from({ length: concurrency }, next),
    ]);
  }

  private async handle(group: Job[]): Promise<JobOutcome[]> {
    try {
      return await this.options.handle(group);
    } catch (error) {
      return group.map(() => ({ status: "retry", error: describeError(error) }));
    }
  }

  /** Repeated through a database outage: the work is done, and only its result is missing. */
  private async settle(job: HeldJob, outcome: JobOutcome, signal: AbortSignal): Promise<void> {
    const { queue, logger } = this.options;
    try {
      for (;;) {
        try {
          if (!(await this.store(job, outcome))) {
            logger.warn({ queue, jobId: job.id }, "Another process took over this job, so its result was dropped");
          }
          return;
        } catch (error) {
          logger.error({ queue, jobId: job.id, error: describeError(error) }, "Storing the result of a job failed");
          // Anything else would fail again. The lease runs out and the job is repeated.
          if (!isTransientDatabaseError(error) || signal.aborted) return;
          await pause(1000, signal);
        }
      }
    } finally {
      this.held.delete(job.id);
    }
  }

  private store(job: HeldJob, outcome: JobOutcome): Promise<boolean> {
    const { pool, onSettled } = this.options;
    const isLast = job.attempts >= job.maxAttempts;
    const status =
      outcome.status === "done" ? "done"
      : outcome.status === "failed" || (outcome.status === "retry" && isLast) ? "dead"
      : "queued";
    const error = "error" in outcome ? outcome.error : null;
    const delayMs =
      outcome.status === "postponed" ? outcome.delayMs
      : outcome.status === "retry" ? Math.max(this.delayFor(job.attempts), outcome.minDelayMs ?? 0)
      : 0;
    return withTransaction(pool, async (db) => {
      const { rowCount } = await db.query(
        `UPDATE jobs SET status = $3, last_error = coalesce($4, last_error), attempts = attempts - $5,
                         run_at = CASE WHEN $3 = 'queued' THEN now() + $6 * interval '1 millisecond' ELSE run_at END,
                         finished_at = CASE WHEN $3 <> 'queued' THEN now() END,
                         lease_token = NULL, lease_expires_at = NULL
         WHERE id = $1 AND lease_token = $2 AND status = 'running'`,
        [job.id, job.leaseToken, status, error, outcome.status === "postponed" ? 1 : 0, delayMs]
      );
      if (rowCount === 0) {
        return false;
      }
      if (outcome.status !== "postponed") {
        await onSettled?.(db, job, { status, error });
      }
      return true;
    });
  }

  private async renew(): Promise<void> {
    const jobs = [...this.held.values()];
    if (jobs.length === 0) return;
    try {
      await this.options.pool.query(
        `UPDATE jobs SET lease_expires_at = now() + $3 * interval '1 millisecond'
         FROM unnest($1::uuid[], $2::uuid[]) AS mine (id, token)
         WHERE jobs.id = mine.id AND jobs.lease_token = mine.token AND jobs.status = 'running'`,
        [jobs.map((job) => job.id), jobs.map((job) => job.leaseToken), this.leaseMs]
      );
    } catch (error) {
      this.options.logger.warn({ queue: this.options.queue, error: describeError(error) }, "Renewing job leases failed");
    }
  }

  /** Jobs this process still works on are left out: after an outage their leases are only not renewed yet. */
  private async releaseExpired(): Promise<void> {
    const { pool, queue, onSettled, logger } = this.options;
    const error = "The process stopped while working on it";
    const released = await withTransaction(pool, async (db) => {
      const { rows } = await db.query<Job & { status: "queued" | "dead" }>(
        `WITH expired AS (
           SELECT id FROM jobs WHERE queue = $1 AND status = 'running' AND lease_expires_at < now() AND id <> ALL($2::uuid[])
           FOR UPDATE SKIP LOCKED
         )
         UPDATE jobs SET status = CASE WHEN attempts >= max_attempts THEN 'dead' ELSE 'queued' END, last_error = $3,
                         finished_at = CASE WHEN attempts >= max_attempts THEN now() END,
                         run_at = now(), lease_token = NULL, lease_expires_at = NULL
         FROM expired WHERE jobs.id = expired.id RETURNING ${JOB_COLUMNS}, jobs.status`,
        [queue, [...this.held.keys()], error]
      );
      for (const { status, ...job } of rows) {
        await onSettled?.(db, job, { status, error });
      }
      return rows.length;
    });
    if (released > 0) {
      logger.warn({ queue, count: released }, "Released jobs whose process stopped");
    }
  }
}
