import { ApiKeyScope, CreateApiKeyInput } from "@sentinel/shared";
import { pool } from "../config/db";
import { Queryable } from "../db/transaction";
import { ServiceRow } from "./servicesRepository";

export interface ApiKeyRow {
  id: string;
  service_id: string;
  name: string;
  scopes: ApiKeyScope[];
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

/** Without the hash, so it can't end up in an answer. */
const COLUMNS = "id, service_id, name, scopes, last_used_at, revoked_at, created_at";

export async function listApiKeys(serviceId: string): Promise<ApiKeyRow[]> {
  const { rows } = await pool.query<ApiKeyRow>(
    `SELECT ${COLUMNS} FROM service_api_keys WHERE service_id = $1 ORDER BY created_at DESC, id`,
    [serviceId]
  );
  return rows;
}

export async function createApiKey(db: Queryable, serviceId: string, input: CreateApiKeyInput, keyHash: string): Promise<ApiKeyRow> {
  const { rows } = await db.query<ApiKeyRow>(
    `INSERT INTO service_api_keys (service_id, name, scopes, key_hash) VALUES ($1, $2, $3, $4) RETURNING ${COLUMNS}`,
    [serviceId, input.name, input.scopes, keyHash]
  );
  return rows[0];
}

export async function findApiKey(db: Queryable, id: string): Promise<ApiKeyRow | null> {
  const { rows } = await db.query<ApiKeyRow>(`SELECT ${COLUMNS} FROM service_api_keys WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

/**
 * False when it was already revoked. Also clears the copy in `services`, which only the previous
 * release reads: going back to it must not bring a revoked key to life.
 */
export async function revokeApiKey(db: Queryable, id: string): Promise<boolean> {
  const { rows } = await db.query<{ service_id: string; key_hash: string }>(
    "UPDATE service_api_keys SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL RETURNING service_id, key_hash",
    [id]
  );
  if (rows.length === 0) return false;
  await db.query("UPDATE services SET api_key_hash = NULL WHERE id = $1 AND api_key_hash = $2", [rows[0].service_id, rows[0].key_hash]);
  return true;
}

/** The service a key belongs to, if the key is valid for this scope. */
export async function findServiceByApiKey(keyHash: string, scope: ApiKeyScope): Promise<ServiceRow | null> {
  const { rows } = await pool.query<ServiceRow & { key_id: string; is_use_due: boolean }>(
    `SELECT s.id, s.name, s.url, s.check_interval_seconds, s.expected_status_code, s.timeout_ms, s.ai_enabled, s.created_at, s.updated_at,
            k.id AS key_id, coalesce(k.last_used_at < now() - interval '1 minute', true) AS is_use_due
     FROM service_api_keys k JOIN services s ON s.id = k.service_id
     WHERE k.key_hash = $1 AND k.revoked_at IS NULL AND $2 = ANY(k.scopes)`,
    [keyHash, scope]
  );
  if (rows.length === 0) return null;
  const { key_id: keyId, is_use_due: isUseDue, ...service } = rows[0];
  if (isUseDue) {
    // Once a minute is precise enough, and saves a write for every reported error.
    await pool.query(
      "UPDATE service_api_keys SET last_used_at = now() WHERE id = $1 AND coalesce(last_used_at < now() - interval '1 minute', true)",
      [keyId]
    );
  }
  return service;
}
