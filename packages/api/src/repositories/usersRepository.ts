import { pool } from "../config/db";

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

export async function createUser(email: string, passwordHash: string, role: "admin" | "viewer"): Promise<UserRow> {
  const query = `
    INSERT INTO users (email, password_hash, role)
    VALUES (LOWER($1), $2, $3)
    RETURNING id, email, password_hash, refresh_token_hash, created_at, updated_at
  `;
  const result = await pool.query<UserRow>(query, [email.trim(), passwordHash, role]);
  return result.rows[0];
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
