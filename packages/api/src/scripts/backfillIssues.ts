/**
 * Gives an issue to every stored error that has none: errors from before Phase 3, and those stored while
 * an older version ran. Safe to stop, to repeat, and to run while Sentinel works.
 *
 *   node dist/scripts/backfillIssues.js
 */
import dotenv from "dotenv";
import path from "path";
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

import { pool } from "../config/db";
import { withTransaction } from "../db/transaction";
import * as errorsRepository from "../repositories/errorsRepository";
import { groupEvent } from "../services/issueGrouping";

const BATCH_SIZE = 200;

async function groupStoredEvent(event: errorsRepository.UngroupedEvent): Promise<"known" | "created" | "skipped"> {
  return withTransaction(async (db) => {
    const occurredAt = await errorsRepository.lockServiceForEvent(db, event.service_id, event.occurred_at);
    if (!occurredAt || !(await errorsRepository.lockUngroupedEvent(db, event.id))) return "skipped";
    const { issueId, errorType, created } = await groupEvent(
      db,
      { ...event, serviceId: event.service_id, occurredAt, stackTrace: event.stack_trace, errorType: event.error_type },
      // No tolerance: old events must not reopen an issue that somebody has resolved since.
      "0 seconds"
    );
    await errorsRepository.setIssueOfEvent(db, event.id, issueId, errorType);
    return created ? "created" : "known";
  });
}

export async function backfillIssues(): Promise<{ events: number; issues: number }> {
  const total = { events: 0, issues: 0 };
  // A batch leaves the list by being grouped, deleted, or taken by a second run, so the list gets empty.
  for (;;) {
    const events = await errorsRepository.listUngroupedEvents(BATCH_SIZE);
    if (events.length === 0) return total;
    for (const event of events) {
      const result = await groupStoredEvent(event);
      if (result !== "skipped") total.events++;
      if (result === "created") total.issues++;
    }
  }
}

if (require.main === module) {
  backfillIssues()
    .then(({ events, issues }) => {
      console.log(`Grouped ${events} error(s). New issues: ${issues}.`);
      return pool.end();
    })
    .catch((error) => {
      console.error(`Failed: ${error.message}. Run it again to continue.`);
      process.exit(1);
    });
}
