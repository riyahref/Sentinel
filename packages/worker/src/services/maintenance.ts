import type { Pool, PoolClient } from "pg";
import { NOTIFICATIONS_QUEUE, NOTIFICATION_CHANNELS, describeError, enqueueJob, pause } from "@sentinel/platform";
import { pool as workerPool } from "../config/db";
import { env } from "../config/env";
import { logger } from "../config/logger";
import { listServicesWithActiveErrorRules } from "../repositories/alertRulesRepository";
import { evaluateRulesForService } from "./alertService";
import { sendHeartbeat } from "./heartbeat";
import { repairServices } from "./repair";
import { deleteOldRows } from "./retention";
import { finishDays } from "./rollups";
import { SelfAlerts } from "./selfAlerts";
import { measureSignals } from "./signals";
import { publishIncidents } from "./workerService";

/** Any number that nothing else in this database uses as an advisory lock. */
const LOCK_KEY = 7364501;
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const WEEK = 7 * 24 * 60 * MINUTE;

export interface MaintenanceTask {
  name: string;
  everyMs: number;
  run(signal: AbortSignal): Promise<void>;
}

/** The backstop for lost triggers, and what resolves an incident once errors have stopped arriving. */
export async function evaluateErrorRules(): Promise<void> {
  for (const serviceId of await listServicesWithActiveErrorRules(workerPool)) {
    try {
      await publishIncidents(await evaluateRulesForService(serviceId));
    } catch (error) {
      logger.error({ serviceId, error: describeError(error) }, "Evaluating error rules failed");
    }
  }
}

/** Once a week, so a webhook that was deleted is noticed before an incident needs it. */
async function sendWeeklyTest(): Promise<void> {
  if (!env.WEEKLY_TEST_MESSAGE) return;
  const week = Math.floor(Date.now() / WEEK);
  for (const channel of NOTIFICATION_CHANNELS) {
    await enqueueJob(workerPool, { queue: NOTIFICATIONS_QUEUE, payload: { event: "test", channel }, dedupeKey: `weekly-test:${week}:${channel}` });
  }
}

/** Verifies yesterday soon after midnight. Once an hour, and at the start, also the last days again. */
function rollupTask(): MaintenanceTask["run"] {
  let nextRecheck = 0;
  return async (signal) => {
    const recheck = Date.now() >= nextRecheck;
    await finishDays(signal, recheck ? 3 : 0);
    if (recheck) nextRecheck = Date.now() + 60 * MINUTE;
  };
}

function defaultTasks(selfAlerts: SelfAlerts): MaintenanceTask[] {
  return [
    { name: "error rules", everyMs: 30 * SECOND, run: evaluateErrorRules },
    { name: "self-alerts", everyMs: 30 * SECOND, run: async () => selfAlerts.update(await measureSignals(await selfAlerts.lastDeadAlert())) },
    { name: "heartbeat", everyMs: MINUTE, run: () => sendHeartbeat(env.HEARTBEAT_URL) },
    { name: "repair", everyMs: MINUTE, run: repairServices },
    { name: "rollups", everyMs: MINUTE, run: rollupTask() },
    { name: "retention", everyMs: 60 * MINUTE, run: (signal) => deleteOldRows(signal) },
    { name: "weekly test message", everyMs: 60 * MINUTE, run: sendWeeklyTest },
  ];
}

export interface MaintenanceOptions {
  pool?: Pool;
  tickMs?: number;
  /** How often a worker that isn't the leader asks for the lock. */
  standbyMs?: number;
  tasks?: MaintenanceTask[];
  onLeader?(): Promise<void>;
}

/**
 * Work that must happen in one worker at a time. The leader holds an advisory lock on a connection of
 * its own, so Postgres hands the role on as soon as that connection ends, whatever the reason.
 */
export async function runMaintenance(signal: AbortSignal, options: MaintenanceOptions = {}): Promise<void> {
  const { pool = workerPool, tickMs = SECOND, standbyMs = 10 * SECOND } = options;
  const selfAlerts = new SelfAlerts();
  const tasks = options.tasks ?? defaultTasks(selfAlerts);
  const onLeader = options.onLeader ?? (options.tasks ? async () => {} : () => selfAlerts.load());

  while (!signal.aborted) {
    let client: PoolClient | undefined;
    let failure: Error | undefined;
    try {
      client = await pool.connect();
      client.on("error", (error) => (failure = error));
      const { rows } = await client.query("SELECT pg_try_advisory_lock($1) AS leads", [LOCK_KEY]);
      if (rows[0].leads) {
        logger.info("This worker runs the maintenance now");
        await onLeader();
        await lead(client, signal, tasks, tickMs);
      }
    } catch (error) {
      failure = error as Error;
      logger.error({ error: describeError(error) }, "The maintenance stopped and will be started again");
    } finally {
      // Closed rather than reused, because that gives the lock back in every case.
      client?.release(failure ?? true);
    }
    await pause(standbyMs, signal);
  }
}

/** Ends when the signal aborts, and throws when the connection with the lock is gone. */
async function lead(client: PoolClient, signal: AbortSignal, tasks: MaintenanceTask[], tickMs: number): Promise<void> {
  const nextRun = new Map<string, number>();
  const running = new Map<string, Promise<void>>();
  // Also ends long tasks when the role is lost.
  const stop = new AbortController();
  const forward = () => stop.abort();
  signal.addEventListener("abort", forward, { once: true });
  try {
    while (!signal.aborted) {
      await client.query("SELECT 1");
      for (const { name, everyMs, run } of tasks) {
        if (running.has(name) || Date.now() < (nextRun.get(name) ?? 0)) continue;
        nextRun.set(name, Date.now() + everyMs);
        const task = run(stop.signal)
          .catch((error) => logger.error({ task: name, error: describeError(error) }, "A maintenance task failed"))
          .finally(() => running.delete(name));
        running.set(name, task);
      }
      await pause(tickMs, signal);
    }
  } finally {
    stop.abort();
    signal.removeEventListener("abort", forward);
    await Promise.all(running.values());
  }
}
