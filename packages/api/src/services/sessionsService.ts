import { createHash, randomBytes, randomUUID } from "crypto";
import { logger } from "../config/logger";
import { Queryable, withTransaction } from "../db/transaction";
import * as sessionsRepository from "../repositories/sessionsRepository";
import * as usersRepository from "../repositories/usersRepository";
import { UserRow } from "../repositories/usersRepository";

/** Covers a reply that got lost and tabs that refresh at the same moment. */
const GRACE_SECONDS = 30;

export interface RefreshToken {
  value: string;
  maxAgeSeconds: number;
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

async function issueToken(db: Queryable, userId: string, familyId: string): Promise<RefreshToken> {
  const value = randomBytes(32).toString("base64url");
  const maxAgeSeconds = await sessionsRepository.createSession(db, { userId, familyId, tokenHash: hashToken(value) });
  return { value, maxAgeSeconds };
}

/** Returns null when the account was disabled or got a new password while its password was being checked. */
export function startSession(user: UserRow): Promise<RefreshToken | null> {
  return withTransaction(async (db) => {
    const current = await usersRepository.lockUser(db, user.id);
    if (!current || current.disabled_at || current.password_hash !== user.password_hash) {
      return null;
    }
    await sessionsRepository.deleteExpiredSessions(db, user.id);
    return issueToken(db, user.id, randomUUID());
  });
}

/**
 * Every change to a user's sessions first locks the user's row. Without that, a session created during
 * a revocation would be missed by it.
 */
async function lockSession(db: Queryable, tokenHash: string) {
  const found = await sessionsRepository.findSession(db, tokenHash);
  const user = found && (await usersRepository.lockUser(db, found.user_id));
  // Read again, because it may have changed while this waited for the lock.
  const session = user && (await sessionsRepository.findSession(db, tokenHash));
  return session ? { user, session } : null;
}

/**
 * Exchanges a refresh token. The new one is null inside the grace period, so whoever holds an old
 * token can't start a second chain with it. Returns null when the session is over.
 */
export function rotateSession(token: string): Promise<{ user: UserRow; refreshToken: RefreshToken | null } | null> {
  return withTransaction(async (db) => {
    const locked = await lockSession(db, hashToken(token));
    if (!locked || locked.session.revoked || locked.session.expired || locked.user.disabled_at) {
      return null;
    }
    const { user, session } = locked;
    if (session.seconds_since_rotation === null) {
      await sessionsRepository.markRotated(db, session.id);
      return { user, refreshToken: await issueToken(db, user.id, session.family_id) };
    }
    if (session.seconds_since_rotation <= GRACE_SECONDS) {
      return { user, refreshToken: null };
    }
    // Two parties hold this session, and nothing tells which one is the owner.
    await sessionsRepository.revokeFamily(db, session.family_id);
    logger.warn({ event: "refresh_token_reuse", userId: user.id }, "An old refresh token was used again. Ended the session");
    return null;
  });
}

export async function endSession(token: string | undefined): Promise<void> {
  if (!token) {
    return;
  }
  await withTransaction(async (db) => {
    const locked = await lockSession(db, hashToken(token));
    if (locked) {
      await sessionsRepository.revokeFamily(db, locked.session.family_id);
    }
  });
}

/** Call it after locking or updating the user in the same transaction. Keeps the session of `currentToken`. */
export async function endOtherSessions(db: Queryable, userId: string, currentToken?: string): Promise<void> {
  const current = currentToken ? await sessionsRepository.findSession(db, hashToken(currentToken)) : null;
  await sessionsRepository.revokeUserSessions(db, userId, current?.family_id ?? null);
}
