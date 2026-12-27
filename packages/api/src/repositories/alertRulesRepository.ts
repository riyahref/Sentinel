import { pool } from "../config/db";
import { Queryable } from "../db/transaction";
import { CreateAlertRuleInput, UpdateAlertRuleInput } from "@sentinel/shared";

export interface AlertRuleRow {
  id: string;
  service_id: string;
  type: string;
  config: any;
  enabled: boolean;
  recovery_count: number;
  created_at: string;
  updated_at: string;
}

const COLUMNS = "id, service_id, type, config, enabled, recovery_count, created_at, updated_at";

export async function createAlertRule(db: Queryable, serviceId: string, input: CreateAlertRuleInput): Promise<AlertRuleRow> {
  const result = await db.query<AlertRuleRow>(
    `INSERT INTO alert_rules (service_id, type, config, enabled, recovery_count) VALUES ($1, $2, $3, $4, $5) RETURNING ${COLUMNS}`,
    [serviceId, input.type, JSON.stringify(input.config), input.enabled ?? true, input.recoveryCount]
  );
  return result.rows[0];
}

/** Archived rules exist only for the history of their incidents, so no query here returns them. */
export async function getAlertRulesForService(serviceId: string): Promise<AlertRuleRow[]> {
  const result = await pool.query<AlertRuleRow>(
    `SELECT ${COLUMNS} FROM alert_rules WHERE service_id = $1 AND archived_at IS NULL ORDER BY created_at DESC`,
    [serviceId]
  );
  return result.rows;
}

export async function getAlertRuleById(id: string, db: Queryable = pool): Promise<AlertRuleRow | null> {
  const result = await db.query<AlertRuleRow>(`SELECT ${COLUMNS} FROM alert_rules WHERE id = $1 AND archived_at IS NULL`, [id]);
  return result.rows[0] || null;
}

/** Fields that are undefined keep their value. */
export async function updateAlertRule(db: Queryable, id: string, input: UpdateAlertRuleInput): Promise<AlertRuleRow> {
  const result = await db.query<AlertRuleRow>(
    `UPDATE alert_rules
     SET type = coalesce($2, type), config = coalesce($3, config), enabled = coalesce($4, enabled),
         recovery_count = coalesce($5, recovery_count), updated_at = now()
     WHERE id = $1 RETURNING ${COLUMNS}`,
    [id, input.type, input.config && JSON.stringify(input.config), input.enabled, input.recoveryCount]
  );
  return result.rows[0];
}

/** Keeps the row, because its incidents refer to it. */
export async function archiveAlertRule(db: Queryable, id: string): Promise<AlertRuleRow> {
  const result = await db.query<AlertRuleRow>(
    `UPDATE alert_rules SET enabled = false, archived_at = now(), updated_at = now() WHERE id = $1 RETURNING ${COLUMNS}`,
    [id]
  );
  return result.rows[0];
}

export async function listAlertRulesWithServiceName(): Promise<Array<AlertRuleRow & { service_name: string }>> {
  const result = await pool.query<AlertRuleRow & { service_name: string }>(
    `SELECT r.id, r.service_id, r.type, r.config, r.enabled, r.recovery_count, r.created_at, r.updated_at, s.name AS service_name
     FROM alert_rules r JOIN services s ON s.id = r.service_id
     WHERE r.archived_at IS NULL
     ORDER BY s.name, r.created_at`
  );
  return result.rows;
}
