import { pool } from "../config/db";

export interface IncidentRow {
  id: string;
  service_id: string;
  rule_id: string;
  opened_at: string;
  resolved_at: string | null;
  summary: string;
  created_at: string;
  updated_at: string;
}

export async function getIncidentsForService(serviceId: string): Promise<IncidentRow[]> {
  const query = `
    SELECT id, service_id, rule_id, opened_at, resolved_at, summary, created_at, updated_at
    FROM incidents
    WHERE service_id = $1
    ORDER BY opened_at DESC
  `;
  const result = await pool.query<IncidentRow>(query, [serviceId]);
  return result.rows;
}
