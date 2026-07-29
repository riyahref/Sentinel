import { CheckResultInput } from "@sentinel/shared";
import { pool } from "../config/db";

export async function insertCheck(input: CheckResultInput): Promise<void> {
  const query = `
    INSERT INTO checks (
      service_id,
      checked_at,
      status_code,
      latency_ms,
      success,
      error_message
    ) VALUES ($1, $2, $3, $4, $5, $6)
    ON CONFLICT (service_id, checked_at) DO NOTHING
  `;

  await pool.query(query, [
    input.serviceId,
    input.checkedAt,
    input.statusCode ?? null,
    input.latencyMs,
    input.success,
    input.errorMessage ?? null,
  ]);
}
