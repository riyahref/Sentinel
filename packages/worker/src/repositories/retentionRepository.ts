import { pool } from "../config/db";

export async function listServiceIds(): Promise<string[]> {
  return (await pool.query<{ id: string }>("SELECT id FROM services")).rows.map(({ id }) => id);
}

/** Per service, because that is what the index on the time starts with. Table and column are never input. */
async function deleteOfService(table: string, column: string, serviceId: string, days: number, limit: number): Promise<number> {
  const { rowCount } = await pool.query(
    `DELETE FROM ${table} WHERE ctid = ANY(ARRAY(
       SELECT ctid FROM ${table} WHERE service_id = $1 AND ${column} < now() - $2 * interval '1 day' ORDER BY ${column} LIMIT $3))`,
    [serviceId, days, limit]
  );
  return rowCount ?? 0;
}

export const deleteChecks = (serviceId: string, days: number, limit: number) =>
  deleteOfService("checks", "checked_at", serviceId, days, limit);

export const deleteRollups = (size: "5m" | "1d", serviceId: string, days: number, limit: number) =>
  deleteOfService(`check_rollups_${size}`, "bucket", serviceId, days, limit);

export const deleteErrors = (serviceId: string, days: number, limit: number) =>
  deleteOfService("error_events", "occurred_at", serviceId, days, limit);

export async function deleteJobs(status: "done" | "dead", days: number, limit: number): Promise<number> {
  const { rowCount } = await pool.query(
    `DELETE FROM jobs WHERE id = ANY(ARRAY(
       SELECT id FROM jobs WHERE status = $1 AND finished_at < now() - $2 * interval '1 day' LIMIT $3))`,
    [status, days, limit]
  );
  return rowCount ?? 0;
}

export async function deleteSessions(days: number, limit: number): Promise<number> {
  const { rowCount } = await pool.query(
    "DELETE FROM sessions WHERE id = ANY(ARRAY(SELECT id FROM sessions WHERE expires_at < now() - $1 * interval '1 day' LIMIT $2))",
    [days, limit]
  );
  return rowCount ?? 0;
}
