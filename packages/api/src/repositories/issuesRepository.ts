import { IssueStatus, ListIssueEventsInput, ListIssuesInput } from "@sentinel/shared";
import { pool } from "../config/db";
import { Queryable } from "../db/transaction";

export interface IssueEvent {
  serviceId: string;
  /** As Postgres writes it, so no microseconds are lost. */
  occurredAt: string;
}

/** Only one transaction at a time gets past this for the same fingerprint, so two first events make one issue. */
export async function lockFingerprint(db: Queryable, serviceId: string, version: number, fingerprint: string): Promise<void> {
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`issue:${serviceId}:${version}:${fingerprint}`]);
}

export async function findIssueByFingerprint(db: Queryable, serviceId: string, version: number, fingerprint: string): Promise<string | null> {
  const { rows } = await db.query<{ issue_id: string }>(
    "SELECT issue_id FROM issue_fingerprints WHERE service_id = $1 AND algo_version = $2 AND fingerprint = $3",
    [serviceId, version, fingerprint]
  );
  return rows[0]?.issue_id ?? null;
}

/** With its first event counted. */
export async function createIssue(
  db: Queryable,
  { serviceId, occurredAt }: IssueEvent,
  issue: { title: string; culprit: string | null; version: number; fingerprint: string }
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO issues (service_id, title, culprit, event_count, first_seen_at, last_seen_at)
     VALUES ($1, $2, $3, 1, $4, $4) RETURNING id`,
    [serviceId, issue.title, issue.culprit, occurredAt]
  );
  await db.query("INSERT INTO issue_fingerprints (service_id, algo_version, fingerprint, issue_id) VALUES ($1, $2, $3, $4)", [
    serviceId,
    issue.version,
    issue.fingerprint,
    rows[0].id,
  ]);
  return rows[0].id;
}

/**
 * Counts one more event. A resolved issue opens again as regressed, unless the event happened more than
 * `lateBy` before the resolution: then it only arrived late. An ignored issue stays ignored.
 */
export async function countEvent(db: Queryable, issueId: string, occurredAt: string, lateBy: string): Promise<void> {
  await db.query(
    `UPDATE issues i SET
       event_count = event_count + 1,
       first_seen_at = least(first_seen_at, $2),
       last_seen_at = greatest(last_seen_at, $2),
       status = CASE WHEN r.again THEN 'open' ELSE status END,
       regressed_at = CASE WHEN r.again THEN now() ELSE regressed_at END,
       resolved_at = CASE WHEN r.again THEN NULL ELSE resolved_at END
     FROM (SELECT status = 'resolved' AND $2::timestamptz > resolved_at - $3::interval AS again FROM issues WHERE id = $1 FOR UPDATE) r
     WHERE i.id = $1`,
    [issueId, occurredAt, lateBy]
  );
}

export interface IssueRow {
  id: string;
  service_id: string;
  title: string;
  culprit: string | null;
  status: IssueStatus;
  event_count: number;
  first_seen_at: string;
  last_seen_at: string;
  resolved_at: string | null;
  regressed_at: string | null;
  isNew: boolean;
  isRegressed: boolean;
  /** 0 to 100. Always 0 for an issue that isn't open. */
  priority: number;
}

export interface IssueEventRow {
  id: string;
  occurred_at: string;
  route: string | null;
  message: string;
  stack_trace: string | null;
  release: string | null;
  error_type: string | null;
}

/** For the last row of a page. JavaScript dates would lose the microseconds. */
const cursorOf = (time: string, id: string) => `to_char(${time} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '_' || ${id} AS cursor`;

const splitCursor = (cursor?: string) => (cursor ? cursor.split("_") : [null, null]);

/** Separates the cursors from the rows. Asks for one row more than the page to know whether another one follows. */
function toPage<T>(rows: (T & { cursor: string })[], limit: number): { rows: T[]; nextCursor: string | null } {
  const page = rows.slice(0, limit);
  return {
    nextCursor: rows.length > limit ? page[page.length - 1].cursor : null,
    rows: page.map(({ cursor: _cursor, ...row }) => row as unknown as T),
  };
}

/**
 * Priority: 40 for a regressed issue, 20 for one first seen in the last 24 hours, and up to 40 for the events
 * of the last hour, 10 for each power of ten. Counting stops where that part is full.
 */
const ISSUES = `
  SELECT i.id, i.service_id, i.title, i.culprit, i.status, i.event_count::float8 AS event_count,
         i.first_seen_at, i.last_seen_at, i.resolved_at, i.regressed_at,
         flags.is_new AS "isNew", flags.is_regressed AS "isRegressed",
         CASE WHEN i.status = 'open'
              THEN (40 * flags.is_regressed::int + 20 * flags.is_new::int + least(40, round(10 * log(1 + recent.events))))::int
              ELSE 0 END AS priority
  FROM issues i
  CROSS JOIN LATERAL (
    SELECT i.first_seen_at > now() - interval '24 hours' AS is_new, i.status = 'open' AND i.regressed_at IS NOT NULL AS is_regressed
  ) flags
  CROSS JOIN LATERAL (
    SELECT count(*) AS events FROM (
      SELECT 1 FROM error_events e WHERE e.issue_id = i.id AND e.occurred_at > now() - interval '1 hour' LIMIT 10000
    ) counted
  ) recent`;

/** An issue that is seen again while somebody pages moves to the first page. */
export async function listIssues(serviceId: string, { status, sort, limit, before }: ListIssuesInput) {
  const order = sort === "priority" ? "priority DESC, last_seen_at DESC, id DESC" : "last_seen_at DESC, id DESC";
  const { rows } = await pool.query<IssueRow & { cursor: string }>(
    `SELECT *, ${cursorOf("last_seen_at", "id")} FROM (${ISSUES}
       WHERE i.service_id = $1 AND ($2::text IS NULL OR i.status = $2)
         AND ($3::timestamptz IS NULL OR (i.last_seen_at, i.id) < ($3, $4::uuid))
     ) listed ORDER BY ${order} LIMIT $5`,
    [serviceId, status ?? null, ...splitCursor(before), limit + 1]
  );
  const page = toPage<IssueRow>(rows, limit);
  return sort === "priority" ? { ...page, nextCursor: null } : page;
}

export async function getIssue(id: string): Promise<(IssueRow & { service_name: string }) | null> {
  const { rows } = await pool.query<IssueRow & { service_name: string }>(
    `SELECT listed.*, s.name AS service_name FROM (${ISSUES} WHERE i.id = $1) listed JOIN services s ON s.id = listed.service_id`,
    [id]
  );
  return rows[0] ?? null;
}

export async function listFingerprints(issueId: string): Promise<{ version: number; value: string; created_at: string }[]> {
  const { rows } = await pool.query(
    "SELECT algo_version AS version, fingerprint AS value, created_at FROM issue_fingerprints WHERE issue_id = $1 ORDER BY created_at, fingerprint",
    [issueId]
  );
  return rows;
}

/** From the newest 1,000 events, so an issue with millions of them stays quick. Newest release first. */
export async function listReleases(issueId: string): Promise<{ release: string; events: number; first_seen_at: string; last_seen_at: string }[]> {
  const { rows } = await pool.query(
    `SELECT release, count(*)::int AS events, min(occurred_at) AS first_seen_at, max(occurred_at) AS last_seen_at
     FROM (SELECT release, occurred_at FROM error_events WHERE issue_id = $1 ORDER BY occurred_at DESC LIMIT 1000) newest
     WHERE release IS NOT NULL GROUP BY release ORDER BY last_seen_at DESC, release`,
    [issueId]
  );
  return rows;
}

export async function listEvents(issueId: string, { limit, before }: ListIssueEventsInput) {
  const { rows } = await pool.query<IssueEventRow & { cursor: string }>(
    `SELECT id, occurred_at, route, message, stack_trace, release, error_type, ${cursorOf("occurred_at", "id")}
     FROM error_events
     WHERE issue_id = $1 AND ($2::timestamptz IS NULL OR (occurred_at, id) < ($2, $3::uuid))
     ORDER BY occurred_at DESC, id DESC LIMIT $4`,
    [issueId, ...splitCursor(before), limit + 1]
  );
  return toPage<IssueEventRow>(rows, limit);
}

export async function lockIssue(db: Queryable, id: string): Promise<{ status: IssueStatus } | null> {
  const { rows } = await db.query<{ status: IssueStatus }>("SELECT status FROM issues WHERE id = $1 FOR UPDATE", [id]);
  return rows[0] ?? null;
}

/** A decision by a person ends a regression. */
export async function setIssueStatus(db: Queryable, id: string, status: IssueStatus): Promise<void> {
  await db.query("UPDATE issues SET status = $2, resolved_at = CASE WHEN $2 = 'resolved' THEN now() END, regressed_at = NULL WHERE id = $1", [id, status]);
}
