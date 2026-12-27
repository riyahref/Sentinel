import { Queryable } from "@sentinel/platform";

export interface AlertRuleRow {
  id: string;
  type: string;
  config: unknown;
  recovery_count: number;
}

export interface OpenIncidentRow {
  id: string;
  healthy_streak: number;
  last_evaluated_check_at: Date | null;
}

export interface ServiceRow {
  id: string;
  name: string;
  check_interval_seconds: number;
}

/**
 * Makes everything that changes a service's checks, rules or incidents wait its turn. New error events
 * are still possible, because their foreign key takes a compatible lock. Null when the service is gone.
 */
export async function lockService(db: Queryable, serviceId: string): Promise<ServiceRow | null> {
  const { rows } = await db.query<ServiceRow>("SELECT id, name, check_interval_seconds FROM services WHERE id = $1 FOR NO KEY UPDATE", [serviceId]);
  return rows[0] ?? null;
}

export async function getEnabledAlertRulesForService(db: Queryable, serviceId: string): Promise<AlertRuleRow[]> {
  const { rows } = await db.query<AlertRuleRow>(
    "SELECT id, type, config, recovery_count FROM alert_rules WHERE service_id = $1 AND enabled ORDER BY created_at, id",
    [serviceId]
  );
  return rows;
}

/**
 * The API accepts a sender's clock that is up to 5 minutes fast. Rows further ahead were stored by older
 * versions, and would otherwise count until their date is reached.
 */
const NOT_IN_THE_FUTURE = "occurred_at <= now() + interval '5 minutes'";

/** Those with errors that may still count, or with an incident to resolve. A window is an hour at most. */
export async function listServicesWithActiveErrorRules(db: Queryable): Promise<string[]> {
  const { rows } = await db.query<{ id: string }>(
    `SELECT DISTINCT r.service_id AS id FROM alert_rules r
     WHERE r.enabled AND r.type = 'error_rate_threshold' AND (
       EXISTS (SELECT 1 FROM incidents WHERE rule_id = r.id AND resolved_at IS NULL)
       OR EXISTS (SELECT 1 FROM error_events WHERE service_id = r.service_id AND occurred_at > now() - interval '1 hour' AND ${NOT_IN_THE_FUTURE}))`
  );
  return rows.map(({ id }) => id);
}

export interface RecentCheck {
  success: boolean;
  latencyMs: number;
  checkedAt: Date;
}

/** Newest first. */
export async function getRecentChecksForService(db: Queryable, serviceId: string, limit: number): Promise<RecentCheck[]> {
  const { rows } = await db.query<RecentCheck>(
    `SELECT success, latency_ms AS "latencyMs", checked_at AS "checkedAt" FROM checks
     WHERE service_id = $1 ORDER BY checked_at DESC LIMIT $2`,
    [serviceId, limit]
  );
  return rows;
}

/** Newest first. Looks at a limited number of checks, so a service that keeps failing stays cheap. */
export async function getRecentSuccessesForService(db: Queryable, serviceId: string, limit: number): Promise<RecentCheck[]> {
  const { rows } = await db.query<RecentCheck>(
    `SELECT * FROM (
       SELECT success, latency_ms AS "latencyMs", checked_at AS "checkedAt" FROM checks
       WHERE service_id = $1 ORDER BY checked_at DESC LIMIT $2::int * 5
     ) recent WHERE success ORDER BY "checkedAt" DESC LIMIT $2`,
    [serviceId, limit]
  );
  return rows;
}

/** At most `limit` of them, because only the number matters and a flood can hold millions. */
export async function getRecentErrorsForService(
  db: Queryable,
  serviceId: string,
  windowSeconds: number,
  limit: number
): Promise<Array<{ occurredAt: Date }>> {
  const { rows } = await db.query<{ occurredAt: Date }>(
    `SELECT occurred_at AS "occurredAt" FROM error_events
     WHERE service_id = $1 AND occurred_at >= now() - $2 * interval '1 second' AND ${NOT_IN_THE_FUTURE} LIMIT $3`,
    [serviceId, windowSeconds, limit]
  );
  return rows;
}

export async function getOpenIncident(db: Queryable, ruleId: string): Promise<OpenIncidentRow | null> {
  const { rows } = await db.query<OpenIncidentRow>(
    "SELECT id, healthy_streak, last_evaluated_check_at FROM incidents WHERE rule_id = $1 AND resolved_at IS NULL",
    [ruleId]
  );
  return rows[0] ?? null;
}

export async function saveRecoveryProgress(
  db: Queryable,
  incidentId: string,
  progress: { healthy_streak: number; last_evaluated_check_at: Date | null }
): Promise<void> {
  await db.query("UPDATE incidents SET healthy_streak = $2, last_evaluated_check_at = $3, updated_at = now() WHERE id = $1", [
    incidentId, progress.healthy_streak, progress.last_evaluated_check_at,
  ]);
}
