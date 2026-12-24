import { pool } from "../config/db";
import { Queryable } from "../db/transaction";
import { CreateAlertRuleInput, UpdateAlertRuleInput } from "@sentinel/shared";

export interface AlertRuleRow {
  id: string;
  service_id: string;
  type: string;
  config: any;
  enabled: boolean;
  created_at: string;
  updated_at: string;
}

/** Returns null when the service doesn't exist. */
export async function createAlertRule(
  db: Queryable,
  serviceId: string,
  input: CreateAlertRuleInput
): Promise<AlertRuleRow | null> {
  // Selecting from services gives no row for a missing service. The share lock keeps one that exists
  // from being deleted before the insert.
  const query = `
    INSERT INTO alert_rules (service_id, type, config, enabled)
    SELECT id, $2, $3, $4 FROM services WHERE id = $1 FOR KEY SHARE
    RETURNING id, service_id, type, config, enabled, created_at, updated_at
  `;
  const result = await db.query<AlertRuleRow>(query, [
    serviceId,
    input.type,
    JSON.stringify(input.config),
    input.enabled ?? true,
  ]);
  return result.rows[0] || null;
}

export async function getAlertRulesForService(serviceId: string): Promise<AlertRuleRow[]> {
  const query = `
    SELECT id, service_id, type, config, enabled, created_at, updated_at
    FROM alert_rules
    WHERE service_id = $1
    ORDER BY created_at DESC
  `;
  const result = await pool.query<AlertRuleRow>(query, [serviceId]);
  return result.rows;
}

export async function getAlertRuleById(id: string): Promise<AlertRuleRow | null> {
  const query = `
    SELECT id, service_id, type, config, enabled, created_at, updated_at
    FROM alert_rules
    WHERE id = $1
  `;
  const result = await pool.query<AlertRuleRow>(query, [id]);
  return result.rows[0] || null;
}

export async function updateAlertRule(
  db: Queryable,
  id: string,
  input: UpdateAlertRuleInput
): Promise<AlertRuleRow | null> {
  const fields: string[] = [];
  const values: any[] = [];
  let paramIdx = 1;

  if (input.type !== undefined) {
    fields.push(`type = $${paramIdx++}`);
    values.push(input.type);
  }
  if (input.config !== undefined) {
    fields.push(`config = $${paramIdx++}`);
    values.push(JSON.stringify(input.config));
  }
  if (input.enabled !== undefined) {
    fields.push(`enabled = $${paramIdx++}`);
    values.push(input.enabled);
  }

  if (fields.length === 0) {
    return getAlertRuleById(id);
  }

  fields.push(`updated_at = NOW()`);
  values.push(id);

  const query = `
    UPDATE alert_rules
    SET ${fields.join(", ")}
    WHERE id = $${paramIdx}
    RETURNING id, service_id, type, config, enabled, created_at, updated_at
  `;

  const result = await db.query<AlertRuleRow>(query, values);
  return result.rows[0] || null;
}

/** Returns the deleted rule, or null when there was none. */
export async function deleteAlertRule(db: Queryable, id: string): Promise<AlertRuleRow | null> {
  const query = `
    DELETE FROM alert_rules WHERE id = $1
    RETURNING id, service_id, type, config, enabled, created_at, updated_at
  `;
  const result = await db.query<AlertRuleRow>(query, [id]);
  return result.rows[0] || null;
}

export async function listAlertRulesWithServiceName(): Promise<Array<AlertRuleRow & { service_name: string }>> {
  const result = await pool.query<AlertRuleRow & { service_name: string }>(
    `SELECT r.id, r.service_id, r.type, r.config, r.enabled, r.created_at, r.updated_at, s.name AS service_name
     FROM alert_rules r JOIN services s ON s.id = r.service_id
     ORDER BY s.name, r.created_at`
  );
  return result.rows;
}
