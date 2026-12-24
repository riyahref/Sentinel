import { randomBytes } from "crypto";
import bcrypt from "bcryptjs";

export const PASSWORD_HASH_ROUNDS = 10;

/**
 * The password every installation got before Phase 0 unless it chose its own. bcrypt hashes can only
 * be compared with the plain value, so it has to stand here. It is never accepted for an account.
 */
export const PUBLISHED_DEFAULT_PASSWORD = "sentinelpass123";

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, PASSWORD_HASH_ROUNDS);
}

export function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function generatePassword(): string {
  return randomBytes(18).toString("base64url");
}
