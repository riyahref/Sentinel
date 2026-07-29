import { pool } from "../config/db";

export interface ServiceRow {
  id: string;
  name: string;
  url: string;
  check_interval_seconds: number;
  expected_status_code: number;
  timeout_ms: number;
  created_at: Date;
  updated_at: Date;
}

export async function listServices(): Promise<ServiceRow[]> {
  const result = await pool.query<ServiceRow>(
    "SELECT id, name, url, check_interval_seconds, expected_status_code, timeout_ms, created_at, updated_at FROM services"
  );
  return result.rows;
}
