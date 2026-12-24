import { ErrorEventInput } from "@sentinel/shared";
import { pool } from "../config/db";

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

export async function createErrorEvent(serviceId: string, input: ErrorEventInput): Promise<ErrorEventRow> {
  const query = `
    INSERT INTO error_events (service_id, occurred_at, route, message, stack_trace)
    VALUES ($1, CASE WHEN $2::timestamptz > now() + $6::interval THEN now() ELSE $2 END, $3, $4, $5)
    RETURNING id, service_id, occurred_at, route, message, stack_trace
  `;
  
  const result = await pool.query<ErrorEventRow>(query, [
    serviceId,
    input.occurredAt,
    input.route ?? null,
    input.message,
    input.stackTrace ?? null,
    MAX_CLOCK_LEAD,
  ]);

  return result.rows[0];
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

