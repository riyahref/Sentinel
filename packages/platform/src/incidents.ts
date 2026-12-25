import { Queryable } from "./database";
import { enqueueJob } from "./jobs";

export const NOTIFICATIONS_QUEUE = "notifications";

/** Fixed rules look at every incident, which takes a moment. */
export const INVESTIGATIONS_QUEUE = "investigations";
/** Runs with a model take minutes, so they have a queue of their own and never hold up the one above. */
export const MODEL_RUNS_QUEUE = "model-runs";
/** Long enough to collect some evidence, and for a short outage to end. */
const INVESTIGATE_AFTER_MS = 60_000;

/** Every incident is announced on each of these. A channel that isn't configured counts as failed, not as sent. */
export const NOTIFICATION_CHANNELS = ["slack"] as const;

export type Resolution = "recovered" | "rule_disabled" | "rule_archived";

/** The rule as it was when the incident opened, because rules can change later. */
export interface RuleSnapshot {
  type: string;
  config: unknown;
  recoveryCount: number;
}

export interface Actor {
  type: "user" | "system" | "ai";
  id?: string;
}

const SYSTEM: Actor = { type: "system" };

export async function addIncidentEvent(
  db: Queryable,
  incidentId: string,
  type: string,
  detail: Record<string, unknown> = {},
  actor: Actor = SYSTEM
): Promise<void> {
  await db.query(
    // The clock, not now(): events of one transaction would otherwise share a time.
    `INSERT INTO incident_events (incident_id, at, type, actor_type, actor_id, detail)
     VALUES ($1, clock_timestamp(), $2, $3, $4, $5)`,
    [incidentId, type, actor.type, actor.id ?? null, JSON.stringify(detail)]
  );
}

async function announce(db: Queryable, incidentId: string, event: "opened" | "resolved"): Promise<void> {
  for (const channel of NOTIFICATION_CHANNELS) {
    await db.query(
      `INSERT INTO notification_deliveries (incident_id, channel, event_key) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [incidentId, channel, event]
    );
    await enqueueJob(db, {
      queue: NOTIFICATIONS_QUEUE,
      payload: { incidentId, channel, event },
      dedupeKey: `incident:${incidentId}:${event}:${channel}`,
    });
  }
}

export interface NewIncident {
  serviceId: string;
  ruleId: string;
  summary: string;
  rule: RuleSnapshot;
  /** Time of the check that broke the rule. Only a newer one counts towards recovery. */
  evaluatedAt: Date | null;
}

/**
 * Both functions below expect the caller to hold the lock on the service, and write the timeline and
 * the notifications in the same transaction. Returns null when the rule already has an open incident.
 */
export async function openIncident(db: Queryable, incident: NewIncident): Promise<string | null> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO incidents (service_id, rule_id, summary, rule_snapshot, last_evaluated_check_at)
     VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING id`,
    [incident.serviceId, incident.ruleId, incident.summary, JSON.stringify(incident.rule), incident.evaluatedAt]
  );
  if (rows.length === 0) {
    return null;
  }
  const [{ id }] = rows;
  await addIncidentEvent(db, id, "opened", { summary: incident.summary });
  await announce(db, id, "opened");
  await enqueueJob(db, { queue: INVESTIGATIONS_QUEUE, payload: { incidentId: id }, dedupeKey: `incident:${id}`, delayMs: INVESTIGATE_AFTER_MS });
  return id;
}

/** Returns false when it was already resolved, so only one caller announces it. */
export async function resolveIncident(
  db: Queryable,
  incidentId: string,
  resolution: Resolution,
  actor: Actor = SYSTEM
): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE incidents SET resolved_at = now(), updated_at = now(), resolution = $2
     WHERE id = $1 AND resolved_at IS NULL`,
    [incidentId, resolution]
  );
  if (rowCount === 0) {
    return false;
  }
  await addIncidentEvent(db, incidentId, "resolved", { resolution }, actor);
  await announce(db, incidentId, "resolved");
  return true;
}
