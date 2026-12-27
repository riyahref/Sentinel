/**
 *   node dist/scripts/notifications.js failed                       lists notifications that were given up
 *   node dist/scripts/notifications.js retry <incident-id|--all>    sends them again
 *   node dist/scripts/notifications.js test                         sends a test message through the running notifier
 */
import dotenv from "dotenv";
import path from "path";
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

import { randomUUID } from "crypto";
import { NOTIFICATIONS_QUEUE, enqueueJob, pause, withTransaction } from "@sentinel/platform";
import { pool } from "../config/db";

const FAILED = `queue = '${NOTIFICATIONS_QUEUE}' AND status = 'dead'`;

async function listFailed(print: (line: string) => void): Promise<number> {
  const { rows } = await pool.query(
    `SELECT payload->>'incidentId' AS incident, payload->>'event' AS event, payload->>'channel' AS channel, attempts, last_error, finished_at
     FROM jobs WHERE ${FAILED} ORDER BY finished_at`
  );
  for (const row of rows) {
    print(`${row.finished_at.toISOString()}  ${row.channel}  ${row.event}  incident=${row.incident ?? "-"}  attempts=${row.attempts}  ${row.last_error}`);
  }
  if (rows.length === 0) print("No failed notifications");
  return 0;
}

async function retry(target: string, print: (line: string) => void): Promise<number> {
  const count = await withTransaction(pool, async (db) => {
    const { rows } = await db.query<{ payload: { incidentId?: string; channel: string; event: string } }>(
      `UPDATE jobs SET status = 'queued', attempts = 0, run_at = now(), finished_at = NULL
       WHERE ${FAILED} AND ($1 = '--all' OR payload->>'incidentId' = $1) RETURNING payload`,
      [target]
    );
    for (const { payload } of rows) {
      await db.query(
        "UPDATE notification_deliveries SET status = 'pending' WHERE incident_id = $1 AND channel = $2 AND event_key = $3 AND status = 'failed'",
        [payload.incidentId ?? null, payload.channel, payload.event]
      );
    }
    return rows.length;
  });
  print(`${count} notification${count === 1 ? "" : "s"} will be sent again`);
  return count > 0 ? 0 : 1;
}

async function sendTest(print: (line: string) => void, waitMs: number): Promise<number> {
  const dedupeKey = `test:${randomUUID()}`;
  await enqueueJob(pool, { queue: NOTIFICATIONS_QUEUE, payload: { event: "test", channel: "slack" }, dedupeKey, maxAttempts: 1 });
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    const { rows } = await pool.query("SELECT status, last_error FROM jobs WHERE dedupe_key = $1", [dedupeKey]);
    if (rows[0]?.status === "done") {
      print("Slack accepted the test message");
      return 0;
    }
    if (rows[0]?.status === "dead") {
      print(`Failed: ${rows[0].last_error}`);
      return 1;
    }
    await pause(100);
  }
  print("No result yet. Is the notifier running?");
  return 1;
}

export async function run(args: string[], print: (line: string) => void, waitMs = 30_000): Promise<number> {
  const [command, target] = args;
  if (command === "failed") return listFailed(print);
  if (command === "retry" && target) return retry(target, print);
  if (command === "test") return sendTest(print, waitMs);
  print("Usage: notifications.js failed | retry <incident-id|--all> | test");
  return 1;
}

if (require.main === module) {
  run(process.argv.slice(2), console.log).then(
    (code) => process.exit(code),
    (error) => {
      console.error(`Failed: ${error.message}`);
      process.exit(1);
    }
  );
}
