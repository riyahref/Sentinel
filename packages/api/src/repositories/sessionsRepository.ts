import { Queryable } from "../db/transaction";

export interface SessionRow {
  id: string;
  user_id: string;
  family_id: string;
  revoked: boolean;
  expired: boolean;
  /** Null for a token that hasn't been replaced yet. */
  seconds_since_rotation: number | null;
}

const IDLE_DAYS = 7;
const MAX_DAYS = 30;

/** Returns how many seconds the new token is valid: 7 days, but never beyond 30 days after signing in. */
export async function createSession(
  db: Queryable,
  { userId, familyId, tokenHash }: { userId: string; familyId: string; tokenHash: string }
): Promise<number> {
  const { rows } = await db.query<{ seconds: number }>(
    `INSERT INTO sessions (user_id, family_id, token_hash, expires_at)
     SELECT $1, $2, $3, least(
       now() + $4 * interval '1 day',
       coalesce((SELECT min(created_at) FROM sessions WHERE family_id = $2), now()) + $5 * interval '1 day'
     )
     RETURNING extract(epoch FROM expires_at - now())::float8 AS seconds`,
    [userId, familyId, tokenHash, IDLE_DAYS, MAX_DAYS]
  );
  return Math.floor(rows[0].seconds);
}

export async function findSession(db: Queryable, tokenHash: string): Promise<SessionRow | null> {
  const { rows } = await db.query<SessionRow>(
    `SELECT id, user_id, family_id, revoked_at IS NOT NULL AS revoked, expires_at <= now() AS expired,
            extract(epoch FROM clock_timestamp() - rotated_at)::float8 AS seconds_since_rotation
     FROM sessions WHERE token_hash = $1`,
    [tokenHash]
  );
  return rows[0] || null;
}

export async function markRotated(db: Queryable, id: string): Promise<void> {
  await db.query("UPDATE sessions SET rotated_at = clock_timestamp() WHERE id = $1", [id]);
}

export async function revokeFamily(db: Queryable, familyId: string): Promise<void> {
  await db.query("UPDATE sessions SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL", [familyId]);
}

export async function revokeUserSessions(db: Queryable, userId: string, exceptFamilyId: string | null = null): Promise<void> {
  await db.query(
    "UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND family_id IS DISTINCT FROM $2 AND revoked_at IS NULL",
    [userId, exceptFamilyId]
  );
}

/** Whole families only: the oldest row of a live one says when the user signed in. */
export async function deleteExpiredSessions(db: Queryable, userId: string): Promise<void> {
  await db.query(
    `DELETE FROM sessions s WHERE user_id = $1
     AND NOT EXISTS (SELECT 1 FROM sessions live WHERE live.family_id = s.family_id AND live.expires_at > now())`,
    [userId]
  );
}
