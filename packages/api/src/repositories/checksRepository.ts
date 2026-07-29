import { pool } from "../config/db";

export interface CheckRow {
  id: string;
  service_id: string;
  checked_at: string;
  status_code: number | null;
  latency_ms: number | null;
  success: boolean;
  error_message: string | null;
  created_at: string;
}

export async function getChecksForService(
  serviceId: string,
  rangeWindow: string = "24 hours",
  limit: number = 500
): Promise<CheckRow[]> {
  const query = `
    SELECT id, service_id, checked_at, status_code, latency_ms, success, error_message, created_at
    FROM checks
    WHERE service_id = $1 AND checked_at >= NOW() - ($2)::INTERVAL
    ORDER BY checked_at DESC
    LIMIT $3
  `;
  const result = await pool.query<CheckRow>(query, [serviceId, rangeWindow, limit]);
  return result.rows;
}

export async function getLatestCheckForService(serviceId: string): Promise<CheckRow | null> {
  const query = `
    SELECT id, service_id, checked_at, status_code, latency_ms, success, error_message, created_at
    FROM checks
    WHERE service_id = $1
    ORDER BY checked_at DESC
    LIMIT 1
  `;
  const result = await pool.query<CheckRow>(query, [serviceId]);
  return result.rows[0] || null;
}
