import { CreateServiceInput } from "@sentinel/shared";
import { pool } from "../config/db";

export type ServiceRow = {
  id: string;
  name: string;
  url: string;
  check_interval_seconds: number;
  expected_status_code: number;
  timeout_ms: number;
  api_key_hash?: string | null;
  created_at: string;
  updated_at: string;
};

const createServiceQuery = `
  INSERT INTO services (name, url, check_interval_seconds, expected_status_code, timeout_ms, api_key_hash)
  VALUES ($1, $2, $3, $4, $5, $6)
  RETURNING id, name, url, check_interval_seconds, expected_status_code, timeout_ms, created_at, updated_at
`;

const listServicesQuery = "SELECT id, name, url, check_interval_seconds, expected_status_code, timeout_ms, created_at, updated_at FROM services ORDER BY created_at DESC";

export async function createService(input: CreateServiceInput, apiKeyHash: string) {
  const result = await pool.query<ServiceRow>(createServiceQuery, [
    input.name,
    input.url,
    input.checkIntervalSeconds,
    input.expectedStatusCode,
    input.timeoutMs,
    apiKeyHash,
  ]);

  return result.rows[0];
}

export async function listServices() {
  const result = await pool.query<ServiceRow>(listServicesQuery);

  return result.rows;
}

export async function findServiceByApiKeyHash(apiKeyHash: string): Promise<ServiceRow | null> {
  const query = "SELECT id, name, url, check_interval_seconds, expected_status_code, timeout_ms, created_at, updated_at FROM services WHERE api_key_hash = $1";
  const result = await pool.query<ServiceRow>(query, [apiKeyHash]);
  return result.rows[0] || null;
}

export async function getServiceById(id: string): Promise<ServiceRow | null> {
  const query = "SELECT id, name, url, check_interval_seconds, expected_status_code, timeout_ms, created_at, updated_at FROM services WHERE id = $1";
  const result = await pool.query<ServiceRow>(query, [id]);
  return result.rows[0] || null;
}