import { Queryable, Resolution } from "@sentinel/platform";

type DeliveryStatus = "pending" | "sent" | "failed";

export interface IncidentToAnnounce {
  id: string;
  serviceName: string;
  summary: string;
  openedAt: Date;
  resolvedAt: Date | null;
  resolution: Resolution | null;
  /** Null when that event was never announced on this channel. */
  openedDelivery: DeliveryStatus | null;
  resolvedDelivery: DeliveryStatus | null;
}

/** Read right before sending, so a message never describes an old state. Null when the service was deleted. */
export async function loadIncident(db: Queryable, incidentId: string, channel: string): Promise<IncidentToAnnounce | null> {
  const { rows } = await db.query<IncidentToAnnounce>(
    `SELECT i.id, s.name AS "serviceName", i.summary, i.opened_at AS "openedAt", i.resolved_at AS "resolvedAt", i.resolution,
            opened.status AS "openedDelivery", resolved.status AS "resolvedDelivery"
     FROM incidents i JOIN services s ON s.id = i.service_id
     LEFT JOIN notification_deliveries opened
       ON opened.incident_id = i.id AND opened.channel = $2 AND opened.event_key = 'opened'
     LEFT JOIN notification_deliveries resolved
       ON resolved.incident_id = i.id AND resolved.channel = $2 AND resolved.event_key = 'resolved'
     WHERE i.id = $1`,
    [incidentId, channel]
  );
  return rows[0] ?? null;
}

/** One that was sent stays sent. */
export async function recordAttempt(
  db: Queryable,
  delivery: { incidentId: string; channel: string; events: string[] },
  status: DeliveryStatus,
  error: string | null
): Promise<void> {
  await db.query(
    `UPDATE notification_deliveries
     SET status = $4, attempts = attempts + 1, last_error = coalesce($5, last_error), sent_at = CASE WHEN $4 = 'sent' THEN now() END
     WHERE incident_id = $1 AND channel = $2 AND event_key = ANY($3) AND status <> 'sent'`,
    [delivery.incidentId, delivery.channel, delivery.events, status, error]
  );
}

export interface Finding {
  incidentId: string;
  serviceName: string;
  category: string;
  confidence: string;
  claims: string[];
}

/** What a model found out. Null without a checked claim, and for low confidence. */
export async function loadFinding(db: Queryable, investigationId: string): Promise<Finding | null> {
  const { rows } = await db.query<Finding>(
    `SELECT v.incident_id AS "incidentId", s.name AS "serviceName", v.report->>'category' AS category, v.report->>'confidence' AS confidence,
            ARRAY(SELECT claim->>'text' FROM jsonb_array_elements(v.report->'claims') AS claim WHERE jsonb_array_length(claim->'evidence') > 0) AS claims
     FROM investigations v JOIN incidents i ON i.id = v.incident_id JOIN services s ON s.id = i.service_id
     WHERE v.id = $1 AND v.status = 'completed' AND v.report->>'confidence' IN ('medium', 'high')`,
    [investigationId]
  );
  return rows[0]?.claims.length ? rows[0] : null;
}
