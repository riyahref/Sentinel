import { Evidence, InvestigationReport, InvestigationStatus, PageInput } from "@sentinel/shared";
import { pool } from "../config/db";
import { Queryable } from "../db/transaction";
import { cursorOf, splitCursor, toPage } from "./paging";

export interface InvestigationRow {
  id: string;
  incident_id: string;
  trigger: "auto" | "manual";
  status: InvestigationStatus;
  /** Why there is no report from the model. */
  status_reason: string | null;
  model: string | null;
  prompt_version: string | null;
  requests: number;
  input_tokens: number;
  cached_input_tokens: number;
  output_tokens: number;
  feedback: "correct" | "partly" | "wrong" | null;
  created_at: string;
  finished_at: string | null;
}

export interface InvestigationDetailRow extends InvestigationRow {
  heuristic_report: InvestigationReport | null;
  report: InvestigationReport | null;
  evidence: Record<string, Evidence>;
}

export interface StepRow {
  attempt: number;
  seq: number;
  tool: string;
  input: unknown;
  output: string | null;
  evidence_ids: string[];
  is_error: boolean;
  duration_ms: number;
}

const COLUMNS = `id, incident_id, trigger, status, status_reason, model, prompt_version, requests, input_tokens, cached_input_tokens,
                 output_tokens, feedback, created_at, finished_at`;

export async function listInvestigations(incidentId: string, { limit, before }: PageInput) {
  const { rows } = await pool.query<InvestigationRow & { cursor: string }>(
    `SELECT ${COLUMNS}, ${cursorOf("created_at", "id")} FROM investigations
     WHERE incident_id = $1 AND ($2::timestamptz IS NULL OR (created_at, id) < ($2, $3::uuid))
     ORDER BY created_at DESC, id DESC LIMIT $4`,
    [incidentId, ...splitCursor(before), limit + 1]
  );
  return toPage<InvestigationRow>(rows, limit);
}

export async function getInvestigation(id: string): Promise<InvestigationDetailRow | null> {
  const { rows } = await pool.query<InvestigationDetailRow>(`SELECT ${COLUMNS}, heuristic_report, report, evidence FROM investigations WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

export async function listSteps(investigationId: string): Promise<StepRow[]> {
  const { rows } = await pool.query<StepRow>(
    `SELECT attempt, seq, tool, input, output, evidence_ids, is_error, duration_ms FROM investigation_steps
     WHERE investigation_id = $1 ORDER BY attempt, seq`,
    [investigationId]
  );
  return rows;
}

export async function findActive(db: Queryable, incidentId: string): Promise<InvestigationRow | null> {
  const { rows } = await db.query<InvestigationRow>(`SELECT ${COLUMNS} FROM investigations WHERE incident_id = $1 AND status IN ('queued','running')`, [incidentId]);
  return rows[0] ?? null;
}

/** Null when another one became active at the same moment. */
export async function createManual(db: Queryable, incidentId: string, userId: string): Promise<InvestigationRow | null> {
  const { rows } = await db.query<InvestigationRow>(
    `INSERT INTO investigations (incident_id, trigger, requested_by) VALUES ($1, 'manual', $2) ON CONFLICT DO NOTHING RETURNING ${COLUMNS}`,
    [incidentId, userId]
  );
  return rows[0] ?? null;
}

/** Null for an unknown incident. */
export async function isAiEnabledFor(db: Queryable, incidentId: string): Promise<boolean | null> {
  const { rows } = await db.query<{ enabled: boolean }>(
    "SELECT s.ai_enabled AS enabled FROM incidents i JOIN services s ON s.id = i.service_id WHERE i.id = $1",
    [incidentId]
  );
  return rows[0]?.enabled ?? null;
}

/** False when there is no finished report to judge, or no such investigation. */
export async function setFeedback(db: Queryable, id: string, userId: string, verdict: string): Promise<boolean> {
  const { rowCount } = await db.query(
    "UPDATE investigations SET feedback = $3, feedback_by = $2 WHERE id = $1 AND status NOT IN ('queued','running') AND coalesce(report, heuristic_report) IS NOT NULL",
    [id, userId, verdict]
  );
  return rowCount === 1;
}
