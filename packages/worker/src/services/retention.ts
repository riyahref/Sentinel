import { CHECK_RETENTION_DAYS, pause } from "@sentinel/platform";
import { logger } from "../config/logger";
import * as retention from "../repositories/retentionRepository";

const ERROR_RETENTION_DAYS = 30;
const DONE_JOB_RETENTION_DAYS = 7;
const DEAD_JOB_RETENTION_DAYS = 30;
const SESSION_RETENTION_DAYS = 7;
const BATCH_SIZE = 5000;
const PAUSE_MS = 100;

/**
 * Deletes what is past its time, in small batches with pauses, so nothing else waits long for a lock.
 * Incidents, issues and the audit log are kept.
 */
export async function deleteOldRows(signal: AbortSignal, batchSize = BATCH_SIZE): Promise<void> {
  const deleted = { checks: 0, errors: 0, jobs: 0, sessions: 0 };
  const drain = async (kind: keyof typeof deleted, deleteBatch: () => Promise<number>) => {
    while (!signal.aborted) {
      const count = await deleteBatch();
      deleted[kind] += count;
      if (count < batchSize) return;
      await pause(PAUSE_MS, signal);
    }
  };
  for (const serviceId of await retention.listServiceIds()) {
    await drain("checks", () => retention.deleteChecks(serviceId, CHECK_RETENTION_DAYS, batchSize));
    await drain("errors", () => retention.deleteErrors(serviceId, ERROR_RETENTION_DAYS, batchSize));
  }
  await drain("jobs", () => retention.deleteJobs("done", DONE_JOB_RETENTION_DAYS, batchSize));
  await drain("jobs", () => retention.deleteJobs("dead", DEAD_JOB_RETENTION_DAYS, batchSize));
  await drain("sessions", () => retention.deleteSessions(SESSION_RETENTION_DAYS, batchSize));
  if (Object.values(deleted).some((count) => count > 0)) {
    logger.info(deleted, "Deleted rows past their retention");
  }
}
