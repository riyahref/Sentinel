import { ListRunbooksInput, RunbookInput } from "@sentinel/shared";
import { pool } from "../config/db";
import { Queryable } from "../db/transaction";
import { cursorOf, splitCursor, toPage } from "./paging";

export interface RunbookOverviewRow {
  id: string;
  title: string;
  rule_types: string[];
  service_ids: string[];
  version: number;
  updated_at: string;
}

export interface RunbookRow extends RunbookOverviewRow {
  body_md: string;
}

const SERVICE_IDS = "ARRAY(SELECT service_id FROM runbook_services WHERE runbook_id = r.id ORDER BY service_id) AS service_ids";
const COLUMNS = `r.id, r.title, r.rule_types, ${SERVICE_IDS}, r.version, r.updated_at`;

/** With search words the best matches come first and there are no pages. The lists leave out the text. */
export async function listRunbooks({ q, limit, before }: ListRunbooksInput) {
  if (q !== undefined) {
    const { rows } = await pool.query<RunbookOverviewRow>(
      `SELECT ${COLUMNS} FROM runbooks r, websearch_to_tsquery('english', $1) query
       WHERE r.search @@ query ORDER BY ts_rank(r.search, query) DESC, r.id LIMIT $2`,
      [q, limit]
    );
    return { rows, nextCursor: null };
  }
  const { rows } = await pool.query<RunbookOverviewRow & { cursor: string }>(
    `SELECT ${COLUMNS}, ${cursorOf("r.updated_at", "r.id")} FROM runbooks r
     WHERE $1::timestamptz IS NULL OR (r.updated_at, r.id) < ($1, $2::uuid)
     ORDER BY r.updated_at DESC, r.id DESC LIMIT $3`,
    [...splitCursor(before), limit + 1]
  );
  return toPage<RunbookOverviewRow>(rows, limit);
}

export async function getRunbook(id: string, db: Queryable = pool): Promise<RunbookRow | null> {
  const { rows } = await db.query<RunbookRow>(`SELECT ${COLUMNS}, r.body_md FROM runbooks r WHERE r.id = $1`, [id]);
  return rows[0] ?? null;
}

export async function lockRunbook(db: Queryable, id: string): Promise<{ title: string; version: number } | null> {
  const { rows } = await db.query<{ title: string; version: number }>("SELECT title, version FROM runbooks WHERE id = $1 FOR UPDATE", [id]);
  return rows[0] ?? null;
}

async function replaceServices(db: Queryable, id: string, serviceIds: string[]): Promise<void> {
  await db.query("DELETE FROM runbook_services WHERE runbook_id = $1", [id]);
  await db.query("INSERT INTO runbook_services (runbook_id, service_id) SELECT $1, unnest($2::uuid[])", [id, serviceIds]);
}

export async function createRunbook(db: Queryable, userId: string, input: RunbookInput): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO runbooks (title, body_md, rule_types, updated_by) VALUES ($1, $2, $3, $4) RETURNING id",
    [input.title, input.bodyMd, input.ruleTypes, userId]
  );
  await replaceServices(db, rows[0].id, input.serviceIds);
  return rows[0].id;
}

export async function updateRunbook(db: Queryable, userId: string, id: string, input: RunbookInput): Promise<void> {
  await db.query(
    `UPDATE runbooks SET title = $2, body_md = $3, rule_types = $4, updated_by = $5, updated_at = now(), version = version + 1
     WHERE id = $1`,
    [id, input.title, input.bodyMd, input.ruleTypes, userId]
  );
  await replaceServices(db, id, input.serviceIds);
}

export async function deleteRunbook(db: Queryable, id: string): Promise<void> {
  await db.query("DELETE FROM runbooks WHERE id = $1", [id]);
}
