import { Queryable } from "../db/transaction";

export type IssueStatus = "open" | "resolved" | "ignored";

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
