import { CauseCategory, ConfirmCauseInput, ListIncidentsInput } from "@sentinel/shared";
import { pool } from "../config/db";
import { Queryable } from "../db/transaction";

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

export interface IncidentWithServiceRow extends IncidentRow {
  service_name: string;
  resolution: string | null;
  acknowledged_at: string | null;
}

export interface IncidentDetailRow extends IncidentWithServiceRow {
  /** The rule when the incident opened. Null for incidents from before Phase 1. */
  rule: { type: string; config: unknown; recoveryCount: number } | null;
  confirmed_category: CauseCategory | null;
  confirmed_cause: string | null;
  confirmed_at: string | null;
}

export interface IncidentEventRow {
  at: string;
  type: string;
  actor_type: "user" | "system" | "ai";
  /** Null for the system and for a deleted user. */
  actor_email: string | null;
  detail: Record<string, unknown>;
}

export interface DeliveryRow {
  channel: string;
  event: string;
  status: "pending" | "sent" | "failed";
  attempts: number;
  last_error: string | null;
  sent_at: string | null;
}

const COLUMNS = `i.id, i.service_id, s.name AS service_name, i.rule_id, i.summary, i.opened_at, i.resolved_at,
                 i.resolution, i.acknowledged_at, i.created_at, i.updated_at`;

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

export async function listIncidents({ status, serviceId, limit, before }: ListIncidentsInput): Promise<IncidentWithServiceRow[]> {
  const { rows } = await pool.query<IncidentWithServiceRow>(
    `SELECT ${COLUMNS} FROM incidents i JOIN services s ON s.id = i.service_id
     WHERE ($1::text IS NULL OR (i.resolved_at IS NULL) = ($1 = 'open'))
       AND ($2::uuid IS NULL OR i.service_id = $2)
       AND ($3::uuid IS NULL OR (i.opened_at, i.id) < (SELECT opened_at, id FROM incidents WHERE id = $3))
     ORDER BY i.opened_at DESC, i.id DESC LIMIT $4`,
    [status ?? null, serviceId ?? null, before ?? null, limit]
  );
  return rows;
}

export async function getIncidentById(id: string): Promise<IncidentDetailRow | null> {
  const { rows } = await pool.query<IncidentDetailRow>(
    `SELECT ${COLUMNS}, i.rule_snapshot AS rule, i.confirmed_category, i.confirmed_cause, i.confirmed_at FROM incidents i JOIN services s ON s.id = i.service_id WHERE i.id = $1`,
    [id]
  );
  return rows[0] ?? null;
}

export async function listIncidentEvents(incidentId: string): Promise<IncidentEventRow[]> {
  const { rows } = await pool.query<IncidentEventRow>(
    `SELECT e.at, e.type, e.actor_type, u.email AS actor_email, e.detail
     FROM incident_events e LEFT JOIN users u ON e.actor_type = 'user' AND u.id::text = e.actor_id
     WHERE e.incident_id = $1 ORDER BY e.at, e.id`,
    [incidentId]
  );
  return rows;
}

export async function listDeliveries(incidentId: string): Promise<DeliveryRow[]> {
  const { rows } = await pool.query<DeliveryRow>(
    `SELECT channel, event_key AS event, status, attempts, last_error, sent_at
     FROM notification_deliveries WHERE incident_id = $1 ORDER BY channel, created_at, event_key`,
    [incidentId]
  );
  return rows;
}

/** Returns the service, or null when nothing changed. */
export async function acknowledgeIncident(db: Queryable, id: string, userId: string): Promise<string | null> {
  const { rows } = await db.query<{ service_id: string }>(
    `UPDATE incidents SET acknowledged_at = now(), acknowledged_by = $2, updated_at = now()
     WHERE id = $1 AND resolved_at IS NULL AND acknowledged_at IS NULL RETURNING service_id`,
    [id, userId]
  );
  return rows[0]?.service_id ?? null;
}

export async function findOpenIncidentOfRule(db: Queryable, ruleId: string): Promise<string | null> {
  const { rows } = await db.query<{ id: string }>("SELECT id FROM incidents WHERE rule_id = $1 AND resolved_at IS NULL", [ruleId]);
  return rows[0]?.id ?? null;
}

/** False for an unknown incident. */
export async function confirmCause(db: Queryable, id: string, userId: string, { category, cause }: ConfirmCauseInput): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE incidents SET confirmed_category = $3, confirmed_cause = $4, confirmed_by = $2, confirmed_at = now(), updated_at = now()
     WHERE id = $1`,
    [id, userId, category, cause]
  );
  return rowCount === 1;
}
