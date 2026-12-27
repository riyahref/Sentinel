import { CreateDeployInput, PageInput } from "@sentinel/shared";
import { pool } from "../config/db";
import { cursorOf, splitCursor, toPage } from "./paging";

export interface DeployRow {
  id: string;
  service_id: string;
  version: string;
  commit_sha: string | null;
  summary: string | null;
  deployed_at: string;
  created_at: string;
}

const COLUMNS = "id, service_id, version, commit_sha, summary, deployed_at, created_at";

/** A pipeline may repeat its call, so the same service, version and time returns the first record. */
export async function createDeploy(serviceId: string, input: CreateDeployInput): Promise<{ deploy: DeployRow; isNew: boolean }> {
  const inserted = await pool.query<DeployRow>(
    `INSERT INTO deploys (service_id, version, commit_sha, summary, deployed_at) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (service_id, version, deployed_at) DO NOTHING RETURNING ${COLUMNS}`,
    [serviceId, input.version, input.commitSha ?? null, input.summary ?? null, input.deployedAt]
  );
  if (inserted.rows[0]) return { deploy: inserted.rows[0], isNew: true };
  const existing = await pool.query<DeployRow>(`SELECT ${COLUMNS} FROM deploys WHERE service_id = $1 AND version = $2 AND deployed_at = $3`, [
    serviceId,
    input.version,
    input.deployedAt,
  ]);
  return { deploy: existing.rows[0], isNew: false };
}

export async function listDeploys(serviceId: string, { limit, before }: PageInput) {
  const { rows } = await pool.query<DeployRow & { cursor: string }>(
    `SELECT ${COLUMNS}, ${cursorOf("deployed_at", "id")} FROM deploys
     WHERE service_id = $1 AND ($2::timestamptz IS NULL OR (deployed_at, id) < ($2, $3::uuid))
     ORDER BY deployed_at DESC, id DESC LIMIT $4`,
    [serviceId, ...splitCursor(before), limit + 1]
  );
  return toPage<DeployRow>(rows, limit);
}
