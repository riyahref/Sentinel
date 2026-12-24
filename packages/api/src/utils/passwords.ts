import { randomBytes } from "crypto";
import bcrypt from "bcryptjs";

export const PASSWORD_HASH_ROUNDS = 10;

/**
 * The password every installation got before Phase 0 unless it chose its own. bcrypt hashes can only
 * be compared with the plain value, so it has to stand here. It is never accepted for an account.
 */
export const PUBLISHED_DEFAULT_PASSWORD = "sentinelpass123";

/**
 * bcrypt runs on the main thread and pauses only every 100ms. Many at once would keep the API from
 * answering anything else, and make healthy Redis calls look like timeouts, so they run one by one.
 */
let previous: Promise<unknown> = Promise.resolve();

function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  const result = previous.then(work);
  previous = result.catch(() => undefined);
  return result;
}

export function hashPassword(password: string): Promise<string> {
  return oneAtATime(() => bcrypt.hash(password, PASSWORD_HASH_ROUNDS));
}

export function verifyPassword(password: string, hash: string): Promise<boolean> {
  return oneAtATime(() => bcrypt.compare(password, hash));
}

export function generatePassword(): string {
  return randomBytes(18).toString("base64url");
}
