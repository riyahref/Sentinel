import { pool } from "../config/db";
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

export async function createAlertRule(
  serviceId: string,
  input: CreateAlertRuleInput
): Promise<AlertRuleRow> {
  const query = `
    INSERT INTO alert_rules (service_id, type, config, enabled)
    VALUES ($1, $2, $3, $4)
    RETURNING id, service_id, type, config, enabled, created_at, updated_at
  `;
  const result = await pool.query<AlertRuleRow>(query, [
    serviceId,
    input.type,
    JSON.stringify(input.config),
    input.enabled ?? true,
  ]);
  return result.rows[0];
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

  const result = await pool.query<AlertRuleRow>(query, values);
  return result.rows[0] || null;
}

export async function deleteAlertRule(id: string): Promise<boolean> {
  const query = `DELETE FROM alert_rules WHERE id = $1`;
  const result = await pool.query(query, [id]);
  return (result.rowCount ?? 0) > 0;
}
