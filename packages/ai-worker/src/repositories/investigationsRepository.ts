import { Evidence, InvestigationReport } from "@sentinel/shared";
import { Queryable } from "@sentinel/platform";
import { ToolStep } from "../agent/tools";
import { TokenUsage } from "../model/provider";

export interface Investigation {
  id: string;
  incidentId: string;
  serviceId: string;
  trigger: "auto" | "manual";
  aiEnabled: boolean;
  isOpen: boolean;
  attempt: number;
  startedAt: Date | null;
}

const COLUMNS = `v.id, v.incident_id AS "incidentId", i.service_id AS "serviceId", v.trigger, s.ai_enabled AS "aiEnabled",
                 i.resolved_at IS NULL AS "isOpen", v.attempt, v.started_at AS "startedAt"`;
const FROM = "FROM investigations v JOIN incidents i ON i.id = v.incident_id JOIN services s ON s.id = i.service_id";

export async function findActive(db: Queryable, id: string): Promise<Investigation | null> {
  const { rows } = await db.query<Investigation>(`SELECT ${COLUMNS} ${FROM} WHERE v.id = $1 AND v.status IN ('queued','running')`, [id]);
  return rows[0] ?? null;
}

/**
 * The one this job created before, or a new one. Null when the incident has a report already or is being
 * looked at, for example because somebody pressed the button first, and when the incident is gone.
 */
export async function createForIncident(db: Queryable, incidentId: string, jobId: string): Promise<string | null> {
  const known = await db.query<{ id: string }>("SELECT id FROM investigations WHERE job_id = $1", [jobId]);
  if (known.rows.length > 0) return known.rows[0].id;
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO investigations (incident_id, trigger, job_id) SELECT id, 'auto', $2 FROM incidents i WHERE id = $1
       AND NOT EXISTS (SELECT 1 FROM investigations v WHERE v.incident_id = i.id AND v.heuristic_report IS NOT NULL)
     ON CONFLICT DO NOTHING RETURNING id`,
    [incidentId, jobId]
  );
  return rows[0]?.id ?? null;
}

export async function saveHeuristic(db: Queryable, id: string, report: InvestigationReport, evidence: Record<string, Evidence>): Promise<void> {
  await db.query("UPDATE investigations SET heuristic_report = $2, evidence = $3 WHERE id = $1 AND status IN ('queued','running')", [id, JSON.stringify(report), JSON.stringify(evidence)]);
}

/** Another automatic run of this service that used the model, or is about to. */
export async function hasRecentAutoRun(db: Queryable, id: string, serviceId: string, withinMinutes: number): Promise<boolean> {
  const { rows } = await db.query<{ found: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM investigations v JOIN incidents i ON i.id = v.incident_id
       WHERE i.service_id = $2 AND v.id <> $1 AND v.trigger = 'auto' AND v.created_at > now() - $3 * interval '1 minute'
         AND (v.requests > 0 OR (v.status IN ('queued','running') AND v.heuristic_report IS NOT NULL))
     ) AS found`,
    [id, serviceId, withinMinutes]
  );
  return rows[0].found;
}

/** The time of the first attempt stays, so a restart doesn't get more of it. */
export async function begin(db: Queryable, id: string, jobId: string, model: string, promptVersion: string): Promise<{ attempt: number; startedAt: Date } | null> {
  const { rows } = await db.query<{ attempt: number; startedAt: Date }>(
    `UPDATE investigations SET status = 'running', attempt = attempt + 1, started_at = coalesce(started_at, now()), job_id = $2, model = $3, prompt_version = $4
     WHERE id = $1 AND status IN ('queued','running') RETURNING attempt, started_at AS "startedAt"`,
    [id, jobId, model, promptVersion]
  );
  return rows[0] ?? null;
}

export async function addStep(db: Queryable, id: string, attempt: number, seq: number, step: ToolStep): Promise<void> {
  await db.query(
    `INSERT INTO investigation_steps (investigation_id, attempt, seq, tool, input, output, evidence_ids, is_error, duration_ms)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [id, attempt, seq, step.tool, JSON.stringify(step.input), JSON.stringify(step.output), step.evidenceIds, step.isError, step.durationMs]
  );
}

/** After each request, so a crash can't hide what was used. */
export async function addUsage(db: Queryable, id: string, usage: TokenUsage | null): Promise<void> {
  await db.query(
    `UPDATE investigations SET requests = requests + 1, input_tokens = input_tokens + $2, cached_input_tokens = cached_input_tokens + $3,
                               output_tokens = output_tokens + $4 WHERE id = $1`,
    [id, usage?.input ?? 0, usage?.cached ?? 0, usage?.output ?? 0]
  );
}

export interface Result {
  status: "completed" | "fallback" | "skipped";
  reason: string | null;
  report?: InvestigationReport;
  heuristic?: InvestigationReport;
  evidence?: Record<string, Evidence>;
}

/** False when another process has taken over since `attempt`, whose result counts then. */
export async function finish(db: Queryable, id: string, attempt: number, { status, reason, report, heuristic, evidence }: Result): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE investigations SET status = $3, status_reason = $4, report = $5, heuristic_report = coalesce($6, heuristic_report),
                               evidence = coalesce($7, evidence), finished_at = now()
     WHERE id = $1 AND attempt = $2 AND status IN ('queued','running')`,
    [id, attempt, status, reason, report ? JSON.stringify(report) : null, heuristic ? JSON.stringify(heuristic) : null, evidence ? JSON.stringify(evidence) : null]
  );
  return rowCount === 1;
}

/** For a job that was given up. Frees the incident for a new investigation. */
export async function giveUp(db: Queryable, jobId: string, id: string | null): Promise<{ id: string; incidentId: string; status: string } | null> {
  const { rows } = await db.query<{ id: string; incidentId: string; status: string }>(
    `UPDATE investigations SET status = CASE WHEN heuristic_report IS NULL THEN 'failed' ELSE 'fallback' END, status_reason = 'internal_error', finished_at = now()
     WHERE (job_id = $1 OR id = $2) AND status IN ('queued','running') RETURNING id, incident_id AS "incidentId", status`,
    [jobId, id]
  );
  return rows[0] ?? null;
}
