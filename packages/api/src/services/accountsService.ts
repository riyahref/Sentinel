import { ChangePasswordInput, CreateUserInput, UpdateUserInput, newPasswordSchema } from "@sentinel/shared";
import { logger } from "../config/logger";
import { isPlaceholder } from "../config/secrets";
import { withTransaction } from "../db/transaction";
import { recordAudit } from "../repositories/auditRepository";
import * as usersRepository from "../repositories/usersRepository";
import { endOtherSessions } from "./sessionsService";
import { ConflictError, NotFoundError, UnauthorizedError, ValidationError } from "../utils/errors";
import { PUBLISHED_DEFAULT_PASSWORD, generatePassword, hashPassword, verifyPassword } from "../utils/passwords";

const DEFAULT_ADMIN_EMAIL = "admin@sentinel.local";

/** Creates the first account when there is none. Safe when several APIs start at once. */
export async function ensureFirstAdmin(): Promise<void> {
  if ((await usersRepository.countUsers()) > 0) {
    return;
  }
  const email = process.env.SENTINEL_ADMIN_EMAIL || DEFAULT_ADMIN_EMAIL;
  const configured = process.env.SENTINEL_ADMIN_PASSWORD;
  if (configured) {
    if (!newPasswordSchema.safeParse(configured).success || isPlaceholder(configured) || configured === PUBLISHED_DEFAULT_PASSWORD) {
      throw new Error("SENTINEL_ADMIN_PASSWORD must have 12 to 72 characters and must not be a published example");
    }
  }
  const password = configured || generatePassword();

  if (!(await usersRepository.createFirstAdmin(email, await hashPassword(password)))) {
    return;
  }
  logger.info({ email }, "Created the first admin account");
  if (!configured) {
    // Not through the logger: this is for the person at the terminal, and appears only once.
    process.stdout.write(
      `\n  First admin account\n    email:    ${email}\n    password: ${password}\n  This password is shown only once. Change it after signing in.\n\n`
    );
  }
}

/** Installations from before Phase 0 may still use the password that stood in the source code. */
export async function assertNoPublishedPassword({ production }: { production: boolean }): Promise<void> {
  const emails: string[] = [];
  for (const user of await usersRepository.listPasswordHashes()) {
    if (await verifyPassword(PUBLISHED_DEFAULT_PASSWORD, user.password_hash)) {
      emails.push(user.email);
    }
  }
  if (emails.length === 0) {
    return;
  }
  const message = `These accounts still use the published default password: ${emails.join(", ")}. Reset it with scripts/resetPassword`;
  if (production) {
    throw new Error(message);
  }
  logger.warn(message);
}

function refusePublishedPassword(password: string): void {
  if (password === PUBLISHED_DEFAULT_PASSWORD) {
    throw new ValidationError("This password has been published. Choose another one");
  }
}

export function listAccounts() {
  return usersRepository.listAccounts();
}

export async function createAccount(actorId: string, input: CreateUserInput) {
  refusePublishedPassword(input.password);
  const passwordHash = await hashPassword(input.password);
  return withTransaction(async (db) => {
    const account = await usersRepository.createAccount(db, input, passwordHash);
    if (!account) {
      throw new ConflictError("An account with this email exists already");
    }
    await recordAudit(db, {
      userId: actorId,
      action: "user.created",
      targetType: "user",
      targetId: account.id,
      detail: { role: account.role },
    });
    return account;
  });
}

export function updateAccount(actorId: string, id: string, input: UpdateUserInput) {
  return withTransaction(async (db) => {
    const removesAdmin = input.role === "viewer" || input.disabled === true;
    if (removesAdmin) {
      const activeAdmins = await usersRepository.lockActiveAdminIds(db);
      if (activeAdmins.length === 1 && activeAdmins[0] === id) {
        throw new ConflictError("This is the last active admin");
      }
    }
    const account = await usersRepository.updateAccount(db, id, input);
    if (!account) {
      throw new NotFoundError("User not found");
    }
    if (input.disabled) {
      await endOtherSessions(db, id);
    }
    await recordAudit(db, { userId: actorId, action: "user.updated", targetType: "user", targetId: id, detail: { ...input } });
    return account;
  });
}

export async function changePassword(
  userId: string,
  input: ChangePasswordInput,
  currentRefreshToken?: string
): Promise<void> {
  const user = await usersRepository.findUserById(userId);
  if (!user || user.disabled_at) {
    throw new UnauthorizedError("This account can no longer sign in");
  }
  // 400, not 401: the session is fine, and clients answer a 401 by refreshing it.
  if (!(await verifyPassword(input.currentPassword, user.password_hash))) {
    throw new ValidationError("The current password is not correct");
  }
  refusePublishedPassword(input.newPassword);
  const passwordHash = await hashPassword(input.newPassword);
  await withTransaction(async (db) => {
    // Hashing takes a while. Someone may have disabled the account or changed the password meanwhile.
    const current = await usersRepository.lockUser(db, userId);
    if (!current || current.disabled_at) {
      throw new UnauthorizedError("This account can no longer sign in");
    }
    if (current.password_hash !== user.password_hash) {
      throw new ValidationError("The current password is not correct");
    }
    await usersRepository.updatePassword(db, userId, passwordHash);
    await endOtherSessions(db, userId, currentRefreshToken);
    await recordAudit(db, { userId, action: "user.password_changed", targetType: "user", targetId: userId });
  });
}
