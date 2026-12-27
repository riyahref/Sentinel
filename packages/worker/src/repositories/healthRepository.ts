import { NOTIFICATIONS_QUEUE, Queryable } from "@sentinel/platform";

const numberOrNull = (value: unknown): number | null => (value === null ? null : Number(value));

/** How late the checks are that are due and not started, p95 over all services. */
export async function getScheduleDelaySeconds(db: Queryable): Promise<number | null> {
  const { rows } = await db.query<{ delay: number | null }>(
    `SELECT percentile_cont(0.95) WITHIN GROUP (ORDER BY greatest(0, extract(epoch FROM now() - next_check_at)))::float8 AS delay
     FROM check_schedules`
  );
  return rows[0].delay;
}

/** From the change to the sent message, p95 over 15 minutes. One that still waits counts with its age. */
export async function getNotificationDelaySeconds(db: Queryable): Promise<number | null> {
  const { rows } = await db.query<{ delay: number | null }>(
    `SELECT percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM coalesce(sent_at, now()) - created_at))::float8 AS delay
     FROM notification_deliveries
     WHERE status = 'pending' OR (status = 'sent' AND created_at > now() - interval '15 minutes')`
  );
  return rows[0].delay;
}

/** Without self-alerts: one that can't be delivered would cause the next. */
export async function countDeadJobs(db: Queryable, since: Date): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM jobs
     WHERE status = 'dead' AND finished_at > $1 AND payload->>'event' IS DISTINCT FROM 'self_alert'`,
    [since]
  );
  return rows[0].n;
}

/** Null when no backup was ever recorded, so an installation without backups isn't warned. */
export async function getBackupAgeHours(db: Queryable): Promise<number | null> {
  const { rows } = await db.query<{ age: number | null }>(
    `SELECT extract(epoch FROM now() - max(at)) / 3600 AS age FROM audit_log
     WHERE target_type = 'backup' AND action = 'backup.completed'`
  );
  return numberOrNull(rows[0].age);
}

export interface SelfAlertState {
  name: string;
  state: "firing" | "resolved";
  /** When it was measured. */
  at: string;
}

/** The newest of each kind. */
export async function getSelfAlertStates(db: Queryable): Promise<SelfAlertState[]> {
  const { rows } = await db.query<SelfAlertState>(
    `SELECT DISTINCT ON (payload->>'name') payload->>'name' AS name, payload->>'state' AS state, payload->>'at' AS at
     FROM jobs WHERE queue = $1 AND payload->>'event' = 'self_alert' ORDER BY payload->>'name', created_at DESC`,
    [NOTIFICATIONS_QUEUE]
  );
  return rows;
}

/** Whether checks still arrive and notifications are still picked up. Retries planned for later don't count. */
export async function isPipelineAlive(db: Queryable): Promise<boolean> {
  const { rows } = await db.query<{ alive: boolean }>(
    `SELECT NOT EXISTS (SELECT 1 FROM jobs WHERE queue = $1 AND status = 'queued' AND run_at < now() - interval '5 minutes')
        AND coalesce(max(coalesce(latest.checked_at, s.created_at)) > now() - (3 * min(s.check_interval_seconds) + 60) * interval '1 second', true)
        AS alive
     FROM services s LEFT JOIN LATERAL (
       SELECT checked_at FROM checks WHERE service_id = s.id ORDER BY checked_at DESC LIMIT 1
     ) latest ON true`,
    [NOTIFICATIONS_QUEUE]
  );
  return rows[0].alive;
}
