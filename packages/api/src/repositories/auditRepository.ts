import { Queryable } from "../db/transaction";

export interface AuditEntry {
  /** Null for a maintenance script. */
  userId: string | null;
  action: string;
  targetType: "user" | "service" | "alert_rule" | "api_key" | "incident" | "issue" | "runbook" | "investigation";
  targetId: string;
  /** Must not hold passwords, keys or URL query strings. */
  detail?: Record<string, unknown>;
}

/** Takes the transaction of the change it describes, so neither exists without the other. */
export async function recordAudit(db: Queryable, entry: AuditEntry): Promise<void> {
  await db.query(
    `INSERT INTO audit_log (actor_type, actor_id, action, target_type, target_id, detail)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      entry.userId ? "user" : "system",
      entry.userId,
      entry.action,
      entry.targetType,
      entry.targetId,
      JSON.stringify(entry.detail ?? {}),
    ]
  );
}
