import { ROLLUP_WIDTH_SQL, startOfDaySql, timeSlotSql } from "@sentinel/platform";
import { CreateServiceInput, UpdateServiceInput } from "@sentinel/shared";
import { pool } from "../config/db";
import { Queryable } from "../db/transaction";
import { CheckRow } from "./checksRepository";

export type ServiceRow = {
  id: string;
  name: string;
  url: string;
  check_interval_seconds: number;
  expected_status_code: number;
  timeout_ms: number;
  ai_enabled: boolean;
  api_key_hash?: string | null;
  created_at: string;
  updated_at: string;
};

const createServiceQuery = `
  INSERT INTO services (name, url, check_interval_seconds, expected_status_code, timeout_ms, api_key_hash)
  VALUES ($1, $2, $3, $4, $5, $6)
  RETURNING id, name, url, check_interval_seconds, expected_status_code, timeout_ms, ai_enabled, created_at, updated_at
`;

/** `api_key_hash` is only a copy for the previous release. Keys are looked up in service_api_keys. */
export async function createService(db: Queryable, input: CreateServiceInput, apiKeyHash: string) {
  const result = await db.query<ServiceRow>(createServiceQuery, [
    input.name,
    input.url,
    input.checkIntervalSeconds,
    input.expectedStatusCode,
    input.timeoutMs,
    apiKeyHash,
  ]);

  return result.rows[0];
}

const SERVICE_COLUMNS =
  "id, name, url, check_interval_seconds, expected_status_code, timeout_ms, ai_enabled, created_at, updated_at";

/** Reads the service and keeps the row locked until the transaction ends. */
export async function lockService(db: Queryable, id: string): Promise<ServiceRow | null> {
  const result = await db.query<ServiceRow>(`SELECT ${SERVICE_COLUMNS} FROM services WHERE id = $1 FOR UPDATE`, [id]);
  return result.rows[0] || null;
}

/** Fields that are undefined keep their value. */
export async function updateService(db: Queryable, id: string, change: UpdateServiceInput): Promise<ServiceRow> {
  const result = await db.query<ServiceRow>(
    `UPDATE services
     SET name = coalesce($2, name), url = coalesce($3, url),
         check_interval_seconds = coalesce($4, check_interval_seconds),
         expected_status_code = coalesce($5, expected_status_code),
         timeout_ms = coalesce($6, timeout_ms), ai_enabled = coalesce($7, ai_enabled), updated_at = clock_timestamp()
     WHERE id = $1 RETURNING ${SERVICE_COLUMNS}`,
    [id, change.name, change.url, change.checkIntervalSeconds, change.expectedStatusCode, change.timeoutMs, change.aiEnabled]
  );
  return result.rows[0];
}

/** Sets when the next check is due, and adds the schedule of a new service. */
export async function scheduleCheck(db: Queryable, serviceId: string, inSeconds: number): Promise<void> {
  await db.query(
    `INSERT INTO check_schedules (service_id, next_check_at) VALUES ($1, now() + $2 * interval '1 second')
     ON CONFLICT (service_id) DO UPDATE SET next_check_at = excluded.next_check_at`,
    [serviceId, inSeconds]
  );
}

/** Its checks, errors, rules and incidents go with it. */
export async function deleteService(db: Queryable, id: string): Promise<ServiceRow | null> {
  const result = await db.query<ServiceRow>(`DELETE FROM services WHERE id = $1 RETURNING ${SERVICE_COLUMNS}`, [id]);
  return result.rows[0] || null;
}

const FROM_7D = "now() - interval '7 days'";
const FROM_30D = "now() - interval '30 days'";
const TODAY = startOfDaySql("now()");
const isVerified = (time: string) =>
  `EXISTS (SELECT 1 FROM check_rollups_1d d WHERE d.service_id = s.id AND d.bucket = ${startOfDaySql(time)})`;

/**
 * The day in which a window begins, when it is verified: the raw checks until the next 5-minute row, and those
 * rows until midnight. A window that begins at midnight has none, because its first day has a daily row.
 */
const firstDaySql = (from: string, columns: string) => {
  const firstRollup = timeSlotSql(ROLLUP_WIDTH_SQL, `${from} + ${ROLLUP_WIDTH_SQL} - interval '1 microsecond'`);
  return `
      SELECT total, ok, covered_seconds, ${columns} FROM check_rollups_5m
      WHERE service_id = s.id AND bucket >= ${firstRollup} AND bucket < ${startOfDaySql(from)} + interval '24 hours'
        AND ${from} > ${startOfDaySql(from)} AND ${isVerified(from)}
      UNION ALL
      SELECT 1, success::int, s.check_interval_seconds, ${columns} FROM checks
      WHERE service_id = s.id AND checked_at >= ${from} AND checked_at < ${firstRollup}
        AND ${from} > ${startOfDaySql(from)} AND ${isVerified(from)}`;
};

const COUNTS_7D_30D = `
  count(*) AS total_30d, count(*) FILTER (WHERE success) AS ok_30d,
  count(*) FILTER (WHERE checked_at >= ${FROM_7D}) AS total_7d, count(*) FILTER (WHERE success AND checked_at >= ${FROM_7D}) AS ok_7d
`;

/**
 * One statement for any number of services. Counts cover every check in the window: a row limit here
 * would hide older failures (E5). They are exact: daily rows count only once they were verified, and
 * everything that no such row covers is counted from the raw checks. That is always so for today.
 *
 * Raw checks are read for all services together. They are stored in order of time, so reading them service
 * by service would visit each page once for every service. Unverified days are usually one or two and are
 * read one by one. Right after an upgrade it is all of them, and then one scan in parallel is several times faster.
 */
const servicesWithHealthQuery = (filter: string) => `
  WITH picked AS MATERIALIZED (
    SELECT * FROM services s ${filter}
  ), recent AS (
    SELECT service_id, count(*)::int AS total_24h, (count(*) FILTER (WHERE success))::int AS ok_24h,
           (count(*) FILTER (WHERE checked_at >= (SELECT ${TODAY})))::int AS total_today,
           (count(*) FILTER (WHERE success AND checked_at >= (SELECT ${TODAY})))::int AS ok_today,
           percentile_disc(ARRAY[0.5, 0.95, 0.99]) WITHIN GROUP (ORDER BY latency_ms) AS percentiles
    FROM checks WHERE service_id = ANY(ARRAY(SELECT id FROM picked)) AND checked_at >= now() - interval '24 hours'
    GROUP BY service_id
  ), unverified_days AS MATERIALIZED (
    SELECT s.id, day FROM picked s CROSS JOIN generate_series(${startOfDaySql(FROM_30D)}, ${TODAY} - interval '24 hours', interval '24 hours') day
    WHERE NOT ${isVerified("day")}
  ), many AS MATERIALIZED (
    SELECT count(DISTINCT day) > 7 AND count(DISTINCT id) > 1 AS days FROM unverified_days
  ), counted AS (
    SELECT counted.* FROM (SELECT DISTINCT day FROM unverified_days WHERE NOT (SELECT days FROM many)) days
    CROSS JOIN LATERAL (
      SELECT service_id, days.day, ${COUNTS_7D_30D} FROM checks
      WHERE service_id = ANY(ARRAY(SELECT id FROM unverified_days u WHERE u.day = days.day))
        AND checked_at >= greatest(days.day, ${FROM_30D}) AND checked_at < days.day + interval '24 hours'
      GROUP BY service_id
    ) counted
    UNION ALL
    SELECT * FROM (
      SELECT service_id, ${startOfDaySql("checked_at")} AS day, ${COUNTS_7D_30D} FROM checks
      WHERE checked_at >= ${FROM_30D} AND checked_at < ${TODAY}
      GROUP BY 1, 2
    ) counted
    WHERE (SELECT days FROM many)
  ), unverified AS (
    SELECT service_id, sum(total_30d)::int AS total_30d, sum(ok_30d)::int AS ok_30d, sum(total_7d)::int AS total_7d, sum(ok_7d)::int AS ok_7d
    FROM counted JOIN unverified_days u ON u.id = service_id AND u.day = counted.day
    GROUP BY service_id
  )
  SELECT s.id, s.name, s.url, s.check_interval_seconds, s.expected_status_code, s.timeout_ms, s.ai_enabled,
         s.created_at, s.updated_at,
         extract(epoch FROM now() - s.created_at)::float8 AS age_seconds,
         latest.id AS check_id, latest.checked_at, latest.status_code, latest.latency_ms, latest.success,
         latest.error_message, latest.error_code, latest.created_at AS check_created_at,
         coalesce(latest.checked_at < now() - 3 * s.check_interval_seconds * interval '1 second', true) AS is_stale,
         EXISTS (SELECT 1 FROM incidents i WHERE i.service_id = s.id AND i.resolved_at IS NULL) AS has_open_incident,
         counts.*, recent.percentiles
  FROM picked s
  LEFT JOIN recent ON recent.service_id = s.id
  LEFT JOIN unverified ON unverified.service_id = s.id
  LEFT JOIN LATERAL (
    SELECT * FROM checks WHERE service_id = s.id ORDER BY checked_at DESC LIMIT 1
  ) latest ON true
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(total) FILTER (WHERE in_24h), 0)::int AS total_24h, coalesce(sum(ok) FILTER (WHERE in_24h), 0)::int AS ok_24h,
           coalesce(sum(covered_seconds) FILTER (WHERE in_24h), 0)::float8 AS covered_24h,
           coalesce(sum(total) FILTER (WHERE in_7d), 0)::int AS total_7d, coalesce(sum(ok) FILTER (WHERE in_7d), 0)::int AS ok_7d,
           coalesce(sum(covered_seconds) FILTER (WHERE in_7d), 0)::float8 AS covered_7d,
           coalesce(sum(total) FILTER (WHERE in_30d), 0)::int AS total_30d, coalesce(sum(ok) FILTER (WHERE in_30d), 0)::int AS ok_30d,
           coalesce(sum(covered_seconds) FILTER (WHERE in_30d), 0)::float8 AS covered_30d
    FROM (
      SELECT total, ok, covered_seconds, false AS in_24h, bucket >= ${FROM_7D} AS in_7d, true AS in_30d FROM check_rollups_1d
      WHERE service_id = s.id AND bucket >= ${FROM_30D} AND bucket < ${TODAY}
      UNION ALL ${firstDaySql(FROM_30D, "false, false, true")}
      UNION ALL ${firstDaySql(FROM_7D, "false, true, false")}
      UNION ALL
      SELECT total, ok, total * s.check_interval_seconds, in_24h, in_7d, in_30d
      FROM (VALUES (recent.total_24h, recent.ok_24h, true, false, false), (recent.total_today, recent.ok_today, false, true, true),
                   (unverified.total_7d, unverified.ok_7d, false, true, false), (unverified.total_30d, unverified.ok_30d, false, false, true)
           ) raw (total, ok, in_24h, in_7d, in_30d)
    ) parts
  ) counts
  ORDER BY s.created_at DESC
`;

type ServiceHealthQueryRow = ServiceRow & {
  age_seconds: number;
  check_id: string | null;
  checked_at: string;
  status_code: number | null;
  latency_ms: number;
  success: boolean;
  error_message: string | null;
  error_code: string | null;
  check_created_at: string;
  is_stale: boolean;
  has_open_incident: boolean;
  total_24h: number;
  ok_24h: number;
  total_7d: number;
  ok_7d: number;
  total_30d: number;
  ok_30d: number;
  covered_24h: number;
  covered_7d: number;
  covered_30d: number;
  percentiles: [number, number, number] | null;
};

export interface CheckCounts {
  total: number;
  ok: number;
  /** Time that the checks stand for: each one counts for the interval that was in force. */
  coveredSeconds: number;
}

export interface ServiceHealth {
  service: ServiceRow;
  ageSeconds: number;
  latestCheck: CheckRow | null;
  isStale: boolean;
  hasOpenIncident: boolean;
  counts: { "24h": CheckCounts; "7d": CheckCounts; "30d": CheckCounts };
  /** p50, p95 and p99 of the last 24 hours. */
  percentiles: [number, number, number] | null;
}

function toServiceHealth(row: ServiceHealthQueryRow): ServiceHealth {
  return {
    service: {
      id: row.id,
      name: row.name,
      url: row.url,
      check_interval_seconds: row.check_interval_seconds,
      expected_status_code: row.expected_status_code,
      timeout_ms: row.timeout_ms,
      ai_enabled: row.ai_enabled,
      created_at: row.created_at,
      updated_at: row.updated_at,
    },
    ageSeconds: row.age_seconds,
    latestCheck: row.check_id
      ? {
          id: row.check_id,
          service_id: row.id,
          checked_at: row.checked_at,
          status_code: row.status_code,
          latency_ms: row.latency_ms,
          success: row.success,
          error_message: row.error_message,
          error_code: row.error_code,
          created_at: row.check_created_at,
        }
      : null,
    isStale: row.is_stale,
    hasOpenIncident: row.has_open_incident,
    counts: {
      "24h": { total: row.total_24h, ok: row.ok_24h, coveredSeconds: row.covered_24h },
      "7d": { total: row.total_7d, ok: row.ok_7d, coveredSeconds: row.covered_7d },
      "30d": { total: row.total_30d, ok: row.ok_30d, coveredSeconds: row.covered_30d },
    },
    percentiles: row.percentiles,
  };
}

export async function listServicesWithHealth(): Promise<ServiceHealth[]> {
  const result = await pool.query<ServiceHealthQueryRow>(servicesWithHealthQuery(""));
  return result.rows.map(toServiceHealth);
}

export async function getServiceWithHealth(id: string): Promise<ServiceHealth | null> {
  const result = await pool.query<ServiceHealthQueryRow>(servicesWithHealthQuery("WHERE s.id = $1"), [id]);
  return result.rows[0] ? toServiceHealth(result.rows[0]) : null;
}

export async function serviceExists(id: string): Promise<boolean> {
  return ((await pool.query("SELECT 1 FROM services WHERE id = $1", [id])).rowCount ?? 0) > 0;
}

/** The ones that exist, locked against deletion until the transaction ends. */
export async function lockExisting(db: Queryable, ids: string[]): Promise<Set<string>> {
  const { rows } = await db.query<{ id: string }>("SELECT id FROM services WHERE id = ANY($1::uuid[]) ORDER BY id FOR KEY SHARE", [ids]);
  return new Set(rows.map(({ id }) => id));
}

export async function getServiceAge(id: string): Promise<{ check_interval_seconds: number; age_seconds: number } | null> {
  const { rows } = await pool.query("SELECT check_interval_seconds, extract(epoch FROM now() - created_at)::float8 AS age_seconds FROM services WHERE id = $1", [id]);
  return rows[0] ?? null;
}
