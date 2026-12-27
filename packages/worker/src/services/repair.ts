import { pool } from "../config/db";
import { logger } from "../config/logger";

/**
 * Adds what the API of the previous release doesn't write, so a service created during a rollback is
 * checked and its key works. A revoked key has a row already and stays revoked. Remove in the next release.
 */
export async function repairServices(): Promise<void> {
  const schedules = await pool.query(
    `INSERT INTO check_schedules (service_id) SELECT id FROM services s
     WHERE NOT EXISTS (SELECT 1 FROM check_schedules WHERE service_id = s.id) ON CONFLICT DO NOTHING`
  );
  const keys = await pool.query(
    `INSERT INTO service_api_keys (service_id, name, key_hash, scopes)
     SELECT id, 'default', api_key_hash, ARRAY['errors:write'] FROM services s
     WHERE api_key_hash IS NOT NULL AND NOT EXISTS (SELECT 1 FROM service_api_keys WHERE key_hash = s.api_key_hash)
     ON CONFLICT DO NOTHING`
  );
  if (schedules.rowCount || keys.rowCount) {
    logger.warn({ schedules: schedules.rowCount, keys: keys.rowCount }, "Added missing schedules or API keys");
  }
}
