import { pool } from "../config/db";
import { Queryable } from "../db/transaction";

export interface DependencyRow {
  id: string;
  name: string;
}

export async function listDependencies(serviceId: string): Promise<DependencyRow[]> {
  const { rows } = await pool.query<DependencyRow>(
    `SELECT s.id, s.name FROM service_dependencies d JOIN services s ON s.id = d.depends_on_id
     WHERE d.service_id = $1 ORDER BY s.name, s.id`,
    [serviceId]
  );
  return rows;
}

export async function replaceDependencies(db: Queryable, serviceId: string, dependsOn: string[]): Promise<void> {
  await db.query("DELETE FROM service_dependencies WHERE service_id = $1", [serviceId]);
  await db.query("INSERT INTO service_dependencies (service_id, depends_on_id) SELECT $1, unnest($2::uuid[])", [serviceId, dependsOn]);
}
