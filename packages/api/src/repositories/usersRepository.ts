import { CreateUserInput, UserRole } from "@sentinel/shared";
import { pool } from "../config/db";
import { Queryable } from "../db/transaction";

export type UserRow = {
  id: string;
  email: string;
  password_hash: string;
  refresh_token_hash?: string | null;
  role: UserRole;
  disabled_at: string | null;
  created_at: string;
  updated_at: string;
};

/** What the API returns about an account. */
export type AccountRow = Pick<UserRow, "id" | "email" | "role" | "disabled_at" | "created_at">;

const ACCOUNT_COLUMNS = "id, email, role, disabled_at, created_at";

export async function findUserByEmail(email: string): Promise<UserRow | null> {
  const query = "SELECT id, email, password_hash, refresh_token_hash, role, disabled_at, created_at, updated_at FROM users WHERE LOWER(email) = LOWER($1)";
  const result = await pool.query<UserRow>(query, [email.trim()]);
  return result.rows[0] || null;
}

export async function findUserById(id: string): Promise<UserRow | null> {
  const query = "SELECT id, email, password_hash, refresh_token_hash, role, disabled_at, created_at, updated_at FROM users WHERE id = $1";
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

export async function listAccounts(): Promise<AccountRow[]> {
  return (await pool.query<AccountRow>(`SELECT ${ACCOUNT_COLUMNS} FROM users ORDER BY email`)).rows;
}

/** Returns null when the email is taken. Emails from before Phase 0 may be stored in mixed case. */
export async function createAccount(
  db: Queryable,
  { email, role }: Pick<CreateUserInput, "email" | "role">,
  passwordHash: string
): Promise<AccountRow | null> {
  const result = await db.query<AccountRow>(
    `INSERT INTO users (email, password_hash, role)
     SELECT LOWER($1), $2, $3 WHERE NOT EXISTS (SELECT 1 FROM users WHERE LOWER(email) = LOWER($1))
     ON CONFLICT DO NOTHING
     RETURNING ${ACCOUNT_COLUMNS}`,
    [email, passwordHash, role]
  );
  return result.rows[0] || null;
}

/** Locks the active admins until the transaction ends, so parallel changes can't remove them all. */
export async function lockActiveAdminIds(db: Queryable): Promise<string[]> {
  const result = await db.query<{ id: string }>(
    "SELECT id FROM users WHERE role = 'admin' AND disabled_at IS NULL ORDER BY id FOR UPDATE"
  );
  return result.rows.map((row) => row.id);
}

/** Disabling also ends the user's sessions. Returns null for an unknown account. */
export async function updateAccount(
  db: Queryable,
  id: string,
  change: { role?: UserRole; disabled?: boolean }
): Promise<AccountRow | null> {
  const result = await db.query<AccountRow>(
    `UPDATE users
     SET role = coalesce($2, role),
         disabled_at = CASE WHEN $3 THEN coalesce(disabled_at, now()) WHEN NOT $3 THEN NULL ELSE disabled_at END,
         refresh_token_hash = CASE WHEN $3 THEN NULL ELSE refresh_token_hash END,
         updated_at = now()
     WHERE id = $1 RETURNING ${ACCOUNT_COLUMNS}`,
    [id, change.role ?? null, change.disabled ?? null]
  );
  return result.rows[0] || null;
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
