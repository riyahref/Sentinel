import { Queryable } from "@sentinel/platform";
import { CheckResultInput } from "@sentinel/shared";

/** Returns false when this check is already stored. */
export async function insertCheck(db: Queryable, input: CheckResultInput): Promise<boolean> {
  const { rowCount } = await db.query(
    `INSERT INTO checks (service_id, checked_at, status_code, latency_ms, success, error_message, error_code)
     VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING`,
    [
      input.serviceId, input.checkedAt, input.statusCode ?? null, input.latencyMs, input.success,
      input.errorMessage ?? null, input.errorCode ?? null,
    ]
  );
  return rowCount === 1;
}
