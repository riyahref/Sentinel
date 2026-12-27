import { Queryable } from "@sentinel/platform";

/**
 * Everything the investigator reads. Each query names the service it reads from; the callers only pass the
 * incident's service and its direct dependencies. The database role behind it can't read more columns than
 * these, see packages/api/src/db/aiRoles.ts.
 */

export interface IncidentFacts {
  id: string;
  serviceId: string;
  serviceName: string;
  openedAt: Date;
  resolvedAt: Date | null;
  summary: string;
  ruleId: string;
  rule: { type: string; config: Record<string, number> } | null;
}

export async function getIncident(db: Queryable, id: string): Promise<IncidentFacts | null> {
  const { rows } = await db.query<IncidentFacts>(
    `SELECT i.id, i.service_id AS "serviceId", s.name AS "serviceName", i.opened_at AS "openedAt", i.resolved_at AS "resolvedAt",
            i.summary, i.rule_id AS "ruleId", i.rule_snapshot AS rule
     FROM incidents i JOIN services s ON s.id = i.service_id WHERE i.id = $1`,
    [id]
  );
  return rows[0] ?? null;
}

export interface ServiceName {
  id: string;
  name: string;
}

export async function listDependencies(db: Queryable, serviceId: string): Promise<ServiceName[]> {
  const { rows } = await db.query<ServiceName>(
    `SELECT s.id, s.name FROM service_dependencies d JOIN services s ON s.id = d.depends_on_id
     WHERE d.service_id = $1 ORDER BY s.name, s.id`,
    [serviceId]
  );
  return rows;
}

export interface TimeRange {
  from: Date;
  to: Date;
}

export interface CheckBucket {
  start: Date;
  checks: number;
  failed: number;
  p95Ms: number;
  /** How often each failure happened, such as {"ENOTFOUND": 3, "HTTP 503": 1}. */
  failures: Record<string, number>;
}

/** An error code, or the status when the service answered with a wrong one. */
const FAILURE = "coalesce(error_code, 'HTTP ' || status_code, 'unknown')";

/** Raw checks in steps of 5 minutes. They are kept for 35 days. */
export async function getCheckBuckets(db: Queryable, serviceId: string, { from, to }: TimeRange): Promise<CheckBucket[]> {
  const { rows } = await db.query<CheckBucket>(
    `WITH found AS (
       SELECT date_bin('5 minutes', checked_at, 'epoch') AS start, success, latency_ms, ${FAILURE} AS failure
       FROM checks WHERE service_id = $1 AND checked_at BETWEEN $2 AND $3
     ), failures AS (
       SELECT start, jsonb_object_agg(failure, n) AS failures
       FROM (SELECT start, failure, count(*) AS n FROM found WHERE NOT success GROUP BY start, failure) counted GROUP BY start
     )
     SELECT found.start, count(*)::int AS checks, count(*) FILTER (WHERE NOT success)::int AS failed,
            percentile_disc(0.95) WITHIN GROUP (ORDER BY latency_ms)::int AS "p95Ms", coalesce(failures.failures, '{}') AS failures
     FROM found LEFT JOIN failures USING (start) GROUP BY found.start, failures.failures ORDER BY found.start`,
    [serviceId, from, to]
  );
  return rows;
}

export interface CheckFacts {
  at: Date;
  success: boolean;
  /** Null for a successful check. */
  failure: string | null;
  latencyMs: number;
}

/** Newest first. */
export async function getLatestChecks(db: Queryable, serviceId: string, { from, to }: TimeRange, limit: number): Promise<CheckFacts[]> {
  const { rows } = await db.query<CheckFacts>(
    `SELECT checked_at AS at, success, CASE WHEN NOT success THEN ${FAILURE} END AS failure, latency_ms AS "latencyMs"
     FROM checks WHERE service_id = $1 AND checked_at BETWEEN $2 AND $3 ORDER BY checked_at DESC LIMIT $4`,
    [serviceId, from, to, limit]
  );
  return rows;
}

/** The first of the failed checks in a row that led up to `at`. Null when the last check before it was fine. */
export async function getFailingSince(db: Queryable, serviceId: string, at: Date): Promise<Date | null> {
  const { rows } = await db.query<{ since: Date | null }>(
    `SELECT min(checked_at) AS since FROM checks
     WHERE service_id = $1 AND checked_at <= $2 AND checked_at > $2::timestamptz - interval '1 day'
       AND checked_at > coalesce((SELECT max(checked_at) FROM checks WHERE service_id = $1 AND checked_at <= $2 AND success), '-infinity')`,
    [serviceId, at]
  );
  return rows[0].since;
}

export interface IssueFacts {
  id: string;
  title: string;
  culprit: string | null;
  status: string;
  firstSeenAt: Date;
  regressedAt: Date | null;
  /** Events inside the time range, and when they happened. */
  events: number;
  firstInRange: Date;
  lastInRange: Date;
  releases: string[];
}

const ISSUE_COLUMNS = `i.id, i.title, i.culprit, i.status, i.first_seen_at AS "firstSeenAt", i.regressed_at AS "regressedAt"`;

/** Issues with events in the time range: new and regressed ones first, then the most frequent. */
export async function getIssues(db: Queryable, serviceId: string, { from, to }: TimeRange, limit: number): Promise<IssueFacts[]> {
  const { rows } = await db.query<IssueFacts>(
    `SELECT ${ISSUE_COLUMNS}, seen.events, seen.first AS "firstInRange", seen.last AS "lastInRange", seen.releases
     FROM (
       SELECT issue_id, count(*)::int AS events, min(occurred_at) AS first, max(occurred_at) AS last,
              coalesce(array_agg(DISTINCT release) FILTER (WHERE release IS NOT NULL), '{}') AS releases
       FROM error_events WHERE service_id = $1 AND occurred_at BETWEEN $2 AND $3 AND issue_id IS NOT NULL GROUP BY issue_id
     ) seen JOIN issues i ON i.id = seen.issue_id
     ORDER BY (i.first_seen_at >= $2 OR i.regressed_at >= $2) DESC NULLS LAST, seen.events DESC, i.id LIMIT $4`,
    [serviceId, from, to, limit]
  );
  return rows;
}

export interface IssueDetail {
  id: string;
  serviceId: string;
  title: string;
  culprit: string | null;
  status: string;
  firstSeenAt: Date;
  regressedAt: Date | null;
  totalEvents: number;
  /** The newest event. Null after the retention removed all of them. */
  sample: { at: Date; message: string; stackTrace: string | null; route: string | null; release: string | null } | null;
}

/** Null when the issue belongs to a service outside `serviceIds`. */
export async function getIssueDetail(db: Queryable, issueId: string, serviceIds: string[]): Promise<IssueDetail | null> {
  const { rows } = await db.query<Omit<IssueDetail, "sample"> & { sample: (Omit<NonNullable<IssueDetail["sample"]>, "at"> & { at: string }) | null }>(
    `SELECT ${ISSUE_COLUMNS}, i.service_id AS "serviceId", i.event_count::float8 AS "totalEvents",
            (SELECT jsonb_build_object('at', e.occurred_at, 'message', e.message, 'stackTrace', e.stack_trace, 'route', e.route, 'release', e.release)
             FROM error_events e WHERE e.issue_id = i.id ORDER BY e.occurred_at DESC LIMIT 1) AS sample
     FROM issues i WHERE i.id = $1 AND i.service_id = ANY($2::uuid[])`,
    [issueId, serviceIds]
  );
  const [found] = rows;
  return found ? { ...found, sample: found.sample && { ...found.sample, at: new Date(found.sample.at) } } : null;
}

export interface DeployFacts {
  id: string;
  version: string;
  commitSha: string | null;
  summary: string | null;
  deployedAt: Date;
}

/** Newest first. */
export async function getDeploys(db: Queryable, serviceId: string, { from, to }: TimeRange, limit: number): Promise<DeployFacts[]> {
  const { rows } = await db.query<DeployFacts>(
    `SELECT id, version, commit_sha AS "commitSha", summary, deployed_at AS "deployedAt" FROM deploys
     WHERE service_id = $1 AND deployed_at BETWEEN $2 AND $3 ORDER BY deployed_at DESC, id LIMIT $4`,
    [serviceId, from, to, limit]
  );
  return rows;
}

export interface RelatedIncident {
  id: string;
  serviceId: string;
  serviceName: string;
  ruleType: string | null;
  openedAt: Date;
  resolvedAt: Date | null;
}

/** Incidents of these services that were open at some time in the range. */
export async function getIncidentsOf(db: Queryable, serviceIds: string[], { from, to }: TimeRange, limit: number): Promise<RelatedIncident[]> {
  const { rows } = await db.query<RelatedIncident>(
    `SELECT i.id, i.service_id AS "serviceId", s.name AS "serviceName", i.rule_snapshot->>'type' AS "ruleType",
            i.opened_at AS "openedAt", i.resolved_at AS "resolvedAt"
     FROM incidents i JOIN services s ON s.id = i.service_id
     WHERE i.service_id = ANY($1::uuid[]) AND i.opened_at <= $3 AND (i.resolved_at IS NULL OR i.resolved_at >= $2)
     ORDER BY i.opened_at DESC, i.id LIMIT $4`,
    [serviceIds, from, to, limit]
  );
  return rows;
}

export interface PastCause {
  id: string;
  openedAt: Date;
  category: string;
  cause: string;
}

/** Only causes that a person confirmed, so a wrong report can't support the next one. */
export async function getPastCauses(db: Queryable, incident: IncidentFacts, limit: number): Promise<PastCause[]> {
  const { rows } = await db.query<PastCause>(
    `SELECT id, opened_at AS "openedAt", confirmed_category AS category, confirmed_cause AS cause FROM incidents
     WHERE service_id = $1 AND rule_id = $2 AND id <> $3 AND opened_at < $4 AND confirmed_category IS NOT NULL
     ORDER BY opened_at DESC, id LIMIT $5`,
    [incident.serviceId, incident.ruleId, incident.id, incident.openedAt, limit]
  );
  return rows;
}

export interface RunbookSection {
  runbookId: string;
  title: string;
  version: number;
  section: string;
}

/**
 * The best sections for some words, from runbooks linked to the service or the rule type, or to nothing at
 * all. A section starts at a "## " heading. One matching word is enough; more of them rank higher.
 */
export async function searchRunbooks(db: Queryable, words: string, serviceId: string, ruleType: string | null, limit: number): Promise<RunbookSection[]> {
  const { rows } = await db.query<RunbookSection>(
    `WITH query AS (SELECT replace(plainto_tsquery('english', $1)::text, '&', '|')::tsquery AS q),
     allowed AS (
       SELECT r.id, r.title, r.body_md, r.version, r.search FROM runbooks r, query WHERE r.search @@ query.q AND (
         EXISTS (SELECT 1 FROM runbook_services s WHERE s.runbook_id = r.id AND s.service_id = $2)
         OR $3::text = ANY(r.rule_types)
         OR (r.rule_types = '{}' AND NOT EXISTS (SELECT 1 FROM runbook_services s WHERE s.runbook_id = r.id)))
     )
     SELECT allowed.id AS "runbookId", allowed.title, allowed.version, trim(part) AS section
     FROM query, allowed, regexp_split_to_table(allowed.body_md, '\\n(?=## )') WITH ORDINALITY AS sections (part, n)
     WHERE trim(part) <> '' AND to_tsvector('english', allowed.title || ' ' || part) @@ query.q
     ORDER BY ts_rank(to_tsvector('english', part), query.q) + 0.5 * ts_rank(allowed.search, query.q) DESC, allowed.id, n LIMIT $4`,
    [words, serviceId, ruleType, limit]
  );
  return rows;
}
