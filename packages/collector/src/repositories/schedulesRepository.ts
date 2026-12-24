import { pool } from "../config/db";

export interface DueService {
  id: string;
  url: string;
  expected_status_code: number;
  timeout_ms: number;
  due_at: Date;
}

/**
 * Takes services whose check is due and sets their next time in the same statement, so no other
 * collector can take the same check. A service keeps its rhythm. After downtime the missed times are
 * skipped and the next one is random within an interval, so that neither a second check follows at once
 * nor all services are checked at the same moment.
 */
export async function claimDueServices(limit: number, collector: string): Promise<DueService[]> {
  const { rows } = await pool.query<DueService>(
    `WITH due AS (
       SELECT service_id, next_check_at FROM check_schedules
       WHERE next_check_at <= now()
       ORDER BY next_check_at
       FOR UPDATE SKIP LOCKED LIMIT $1
     )
     UPDATE check_schedules cs
     SET next_check_at = CASE WHEN cs.next_check_at + i.step > now() THEN cs.next_check_at + i.step
                              ELSE now() + i.step * (0.5 + random() / 2) END,
         last_claimed_at = now(), last_claimed_by = $2
     FROM due JOIN services s ON s.id = due.service_id
       CROSS JOIN LATERAL (SELECT make_interval(secs => s.check_interval_seconds) AS step) i
     WHERE cs.service_id = due.service_id
     RETURNING s.id, s.url, s.expected_status_code, s.timeout_ms, due.next_check_at AS due_at`,
    [limit, collector]
  );
  return rows;
}
