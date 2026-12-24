import { pool } from "../config/db";
import { Queryable } from "../db/transaction";

export type UserRow = {
  id: string;
  email: string;
  password_hash: string;
  refresh_token_hash?: string | null;
  created_at: string;
  updated_at: string;
};

export async function findUserByEmail(email: string): Promise<UserRow | null> {
  const query = "SELECT id, email, password_hash, refresh_token_hash, created_at, updated_at FROM users WHERE LOWER(email) = LOWER($1)";
  const result = await pool.query<UserRow>(query, [email.trim()]);
  return result.rows[0] || null;
}

export async function findUserById(id: string): Promise<UserRow | null> {
  const query = "SELECT id, email, password_hash, refresh_token_hash, created_at, updated_at FROM users WHERE id = $1";
  const result = await pool.query<UserRow>(query, [id]);
  return result.rows[0] || null;
}

/** Returns false when an account exists by now, or another process created this one first. */
export async function createFirstAdmin(email: string, passwordHash: string): Promise<boolean> {
  const result = await pool.query(
    `INSERT INTO users (email, password_hash, role)
     SELECT LOWER($1), $2, 'admin' WHERE NOT EXISTS (SELECT 1 FROM users)
     ON CONFLICT DO NOTHING`,
    [email.trim(), passwordHash]
  );
  return result.rowCount === 1;
}

export async function listPasswordHashes(): Promise<Array<Pick<UserRow, "email" | "password_hash">>> {
  return (await pool.query("SELECT email, password_hash FROM users ORDER BY email")).rows;
}

/** Also ends the sessions that were started with the old password. */
export async function updatePassword(db: Queryable, userId: string, passwordHash: string): Promise<void> {
  await db.query("UPDATE users SET password_hash = $2, refresh_token_hash = NULL, updated_at = now() WHERE id = $1", [
    userId,
    passwordHash,
  ]);
}

export async function updateRefreshTokenHash(userId: string, refreshTokenHash: string | null): Promise<void> {
  const query = "UPDATE users SET refresh_token_hash = $1, updated_at = now() WHERE id = $2";
  await pool.query(query, [refreshTokenHash, userId]);
}

export async function countUsers(): Promise<number> {
  const query = "SELECT COUNT(*) FROM users";
  const result = await pool.query<{ count: string }>(query);
  return parseInt(result.rows[0].count, 10);
}
