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

/**
 * One statement for any number of services. Counts cover every check in the window: a row limit here
 * would hide older failures (E5).
 */
const servicesWithHealthQuery = (filter: string) => `
  SELECT s.id, s.name, s.url, s.check_interval_seconds, s.expected_status_code, s.timeout_ms, s.ai_enabled,
         s.created_at, s.updated_at,
         extract(epoch FROM now() - s.created_at)::float8 AS age_seconds,
         latest.id AS check_id, latest.checked_at, latest.status_code, latest.latency_ms, latest.success,
         latest.error_message, latest.error_code, latest.created_at AS check_created_at,
         coalesce(latest.checked_at < now() - 3 * s.check_interval_seconds * interval '1 second', true) AS is_stale,
         EXISTS (SELECT 1 FROM incidents i WHERE i.service_id = s.id AND i.resolved_at IS NULL) AS has_open_incident,
         coalesce(counts.total_24h, 0)::int AS total_24h, coalesce(counts.ok_24h, 0)::int AS ok_24h,
         coalesce(counts.total_7d, 0)::int AS total_7d, coalesce(counts.ok_7d, 0)::int AS ok_7d,
         coalesce(counts.total_30d, 0)::int AS total_30d, coalesce(counts.ok_30d, 0)::int AS ok_30d,
         latency.percentiles
  FROM services s
  LEFT JOIN LATERAL (
    SELECT * FROM checks WHERE service_id = s.id ORDER BY checked_at DESC LIMIT 1
  ) latest ON true
  LEFT JOIN (
    SELECT service_id,
           count(*) FILTER (WHERE checked_at >= now() - interval '24 hours') AS total_24h,
           count(*) FILTER (WHERE success AND checked_at >= now() - interval '24 hours') AS ok_24h,
           count(*) FILTER (WHERE checked_at >= now() - interval '7 days') AS total_7d,
           count(*) FILTER (WHERE success AND checked_at >= now() - interval '7 days') AS ok_7d,
           count(*) AS total_30d,
           count(*) FILTER (WHERE success) AS ok_30d
    FROM checks
    WHERE checked_at >= now() - interval '30 days'
    GROUP BY service_id
  ) counts ON counts.service_id = s.id
  LEFT JOIN LATERAL (
    SELECT percentile_disc(ARRAY[0.5, 0.95, 0.99]) WITHIN GROUP (ORDER BY latency_ms) AS percentiles
    FROM checks
    WHERE service_id = s.id AND checked_at >= now() - interval '24 hours'
  ) latency ON true
  ${filter}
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
  percentiles: [number, number, number] | null;
};

export interface CheckCounts {
  total: number;
  ok: number;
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
      "24h": { total: row.total_24h, ok: row.ok_24h },
      "7d": { total: row.total_7d, ok: row.ok_7d },
      "30d": { total: row.total_30d, ok: row.ok_30d },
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
