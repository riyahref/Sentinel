import { pool } from "../config/db";

export interface AlertRuleRow {
  id: string;
  service_id: string;
  type: "consecutive_failures" | "latency_p95_threshold" | "error_rate_threshold";
  config: any;
  enabled: boolean;
}

export interface IncidentRow {
  id: string;
  service_id: string;
  rule_id: string;
  opened_at: string;
  resolved_at: string | null;
  summary: string;
}

export interface ServiceRow {
  id: string;
  name: string;
}

export async function getEnabledAlertRulesForService(serviceId: string): Promise<AlertRuleRow[]> {
  const result = await pool.query<AlertRuleRow>(
    "SELECT id, service_id, type, config, enabled FROM alert_rules WHERE service_id = $1 AND enabled = true",
    [serviceId]
  );
  return result.rows;
}

export async function getRecentChecksForService(serviceId: string, limit: number = 20) {
  const result = await pool.query(
    "SELECT success, latency_ms as \"latencyMs\", checked_at as \"checkedAt\" FROM checks WHERE service_id = $1 ORDER BY checked_at DESC LIMIT $2",
    [serviceId, limit]
  );
  return result.rows;
}

export async function getRecentErrorsForService(serviceId: string, windowSeconds: number = 300) {
  const result = await pool.query(
    "SELECT occurred_at as \"occurredAt\" FROM error_events WHERE service_id = $1 AND occurred_at >= NOW() - ($2 || ' seconds')::INTERVAL ORDER BY occurred_at DESC",
    [serviceId, windowSeconds]
  );
  return result.rows;
}

export async function getOpenIncident(serviceId: string, ruleId: string): Promise<IncidentRow | null> {
  const result = await pool.query<IncidentRow>(
    "SELECT id, service_id, rule_id, opened_at, resolved_at, summary FROM incidents WHERE service_id = $1 AND rule_id = $2 AND resolved_at IS NULL LIMIT 1",
    [serviceId, ruleId]
  );
  return result.rows[0] || null;
}

/**
 * Returns null when another worker already opened an incident for this rule. No conflict target is
 * named, so the insert also works on a schema that doesn't have the unique index yet.
 */
export async function createIncident(
  serviceId: string,
  ruleId: string,
  summary: string
): Promise<IncidentRow | null> {
  const result = await pool.query<IncidentRow>(
    `INSERT INTO incidents (service_id, rule_id, summary)
     VALUES ($1, $2, $3)
     ON CONFLICT DO NOTHING
     RETURNING id, service_id, rule_id, opened_at, resolved_at, summary`,
    [serviceId, ruleId, summary]
  );
  return result.rows[0] || null;
}

export async function resolveIncident(incidentId: string): Promise<IncidentRow> {
  const result = await pool.query<IncidentRow>(
    `UPDATE incidents
     SET resolved_at = NOW(), updated_at = NOW()
     WHERE id = $1
     RETURNING id, service_id, rule_id, opened_at, resolved_at, summary`,
    [incidentId]
  );
  return result.rows[0];
}

export async function getServiceName(serviceId: string): Promise<string> {
  const result = await pool.query<ServiceRow>(
    "SELECT name FROM services WHERE id = $1",
    [serviceId]
  );
  return result.rows[0]?.name || serviceId;
}
