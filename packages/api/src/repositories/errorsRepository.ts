import { ErrorEventInput } from "@sentinel/shared";
import { pool } from "../config/db";
import { Queryable } from "../db/transaction";

export type ErrorEventRow = {
  id: string;
  service_id: string;
  occurred_at: string;
  route: string | null;
  message: string;
  stack_trace: string | null;
};

/** An `occurredAt` further ahead than any clock should be is replaced by the server's time. */
const MAX_CLOCK_LEAD = "5 minutes";

/**
 * The time to store for an event, or null when the service is gone. Keeps the service from being deleted
 * until the transaction ends, because deleting it takes the same locks in another order.
 */
export async function lockServiceForEvent(db: Queryable, serviceId: string, occurredAt: string): Promise<string | null> {
  const { rows } = await db.query<{ occurred_at: string }>(
    `SELECT (CASE WHEN $2::timestamptz > now() + $3::interval THEN now() ELSE $2 END)::text AS occurred_at
     FROM services WHERE id = $1 FOR KEY SHARE`,
    [serviceId, occurredAt, MAX_CLOCK_LEAD]
  );
  return rows[0]?.occurred_at ?? null;
}

export async function createErrorEvent(
  db: Queryable,
  serviceId: string,
  issueId: string,
  input: ErrorEventInput
): Promise<ErrorEventRow> {
  const { rows } = await db.query<ErrorEventRow>(
    `INSERT INTO error_events (service_id, issue_id, occurred_at, route, message, stack_trace, release, error_type)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id, service_id, occurred_at, route, message, stack_trace`,
    [serviceId, issueId, input.occurredAt, input.route ?? null, input.message, input.stackTrace ?? null, input.release ?? null, input.errorType ?? null]
  );
  return rows[0];
}

export interface UngroupedEvent {
  id: string;
  service_id: string;
  occurred_at: string;
  route: string | null;
  message: string;
  stack_trace: string | null;
  error_type: string | null;
}

/** Oldest first. Events from before issues existed, or stored while an older version ran. */
export async function listUngroupedEvents(limit: number): Promise<UngroupedEvent[]> {
  const { rows } = await pool.query<UngroupedEvent>(
    `SELECT id, service_id, occurred_at::text AS occurred_at, route, message, stack_trace, error_type
     FROM error_events WHERE issue_id IS NULL ORDER BY occurred_at LIMIT $1`,
    [limit]
  );
  return rows;
}

/** False when it is gone or has an issue by now. */
export async function lockUngroupedEvent(db: Queryable, id: string): Promise<boolean> {
  return (await db.query("SELECT 1 FROM error_events WHERE id = $1 AND issue_id IS NULL FOR UPDATE", [id])).rows.length > 0;
}

export async function setIssueOfEvent(db: Queryable, id: string, issueId: string, errorType: string | null): Promise<void> {
  await db.query("UPDATE error_events SET issue_id = $2, error_type = $3 WHERE id = $1", [id, issueId, errorType]);
}

export async function getErrorsForService(
  serviceId: string,
  rangeWindow: string = "24 hours",
  limit: number = 100
): Promise<ErrorEventRow[]> {
  const query = `
    SELECT id, service_id, occurred_at, route, message, stack_trace
    FROM error_events
    WHERE service_id = $1 AND occurred_at >= NOW() - ($2)::INTERVAL
    ORDER BY occurred_at DESC
    LIMIT $3
  `;
  const result = await pool.query<ErrorEventRow>(query, [serviceId, rangeWindow, limit]);
  return result.rows;
}
