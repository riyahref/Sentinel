import { CheckResultInput, IncidentChange } from "@sentinel/shared";
import { CHECK_RETENTION_DAYS, PoisonMessageError, isPastCheckRetention, withTransaction } from "@sentinel/platform";
import { pool } from "../config/db";
import { lockService } from "../repositories/alertRulesRepository";
import { insertCheck } from "../repositories/checksRepository";
import { addToRollups } from "../repositories/rollupsRepository";
import { evaluateRules } from "./alertService";

/** Older checks arrive after an outage. They fill in the history, but it is too late to alert on them. */
const MAX_AGE_FOR_ALERTS_MS = 10 * 60 * 1000;

export interface IngestResult {
  /** False for a repeated delivery and for a service that was deleted. */
  stored: boolean;
  incidents: IncidentChange[];
}

/**
 * Stores a check together with everything that follows from it. After a crash at any point, either all
 * of it exists or none, and a repeated delivery finds the check and changes nothing.
 */
export async function ingestCheck(check: CheckResultInput): Promise<IngestResult> {
  if (isPastCheckRetention(check.checkedAt)) {
    throw new PoisonMessageError(`The check is older than ${CHECK_RETENTION_DAYS} days`);
  }
  return withTransaction(pool, async (db) => {
    const service = await lockService(db, check.serviceId);
    if (!service || !(await insertCheck(db, check))) {
      return { stored: false, incidents: [] };
    }
    await addToRollups(db, check, service.check_interval_seconds);
    const isRecent = Date.now() - new Date(check.checkedAt).getTime() < MAX_AGE_FOR_ALERTS_MS;
    return { stored: true, incidents: isRecent ? await evaluateRules(db, service) : [] };
  });
}
