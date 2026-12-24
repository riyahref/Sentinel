/**
 * Sets a new password for an account, for example when nobody can sign in.
 *
 *   node dist/scripts/resetPassword.js --email <email> [--make-admin]
 *
 * Prints a generated password once. To choose it, set SENTINEL_NEW_PASSWORD: an argument would be
 * visible in the process list. Needs only DATABASE_URL, and also works on a database from before
 * Phase 0, because a default password must be replaced before the upgrade.
 */
import dotenv from "dotenv";
import path from "path";
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

import { newPasswordSchema } from "@sentinel/shared";
import { Pool } from "pg";
import { requireDatabaseUrl } from "../config/databaseUrl";
import { withTransaction } from "../db/transaction";
import { recordAudit } from "../repositories/auditRepository";
import { revokeUserSessions } from "../repositories/sessionsRepository";
import { PUBLISHED_DEFAULT_PASSWORD, generatePassword, hashPassword } from "../utils/passwords";

export async function resetPassword(
  pool: Pool,
  { email, password = generatePassword(), makeAdmin = false }: { email: string; password?: string; makeAdmin?: boolean }
): Promise<{ password: string }> {
  if (!newPasswordSchema.safeParse(password).success || password === PUBLISHED_DEFAULT_PASSWORD) {
    throw new Error("The new password must have 12 to 72 characters and must not be the published default");
  }
  const passwordHash = await hashPassword(password);

  await withTransaction(async (db) => {
    const { rows: schema } = await db.query("SELECT to_regclass('sessions') IS NOT NULL AS has_phase_0");
    const hasPhase0: boolean = schema[0].has_phase_0;
    if (makeAdmin && !hasPhase0) {
      throw new Error("--make-admin needs the Phase 0 migration. That migration makes every existing account an admin");
    }
    const { rows } = await db.query(
      `UPDATE users SET password_hash = $2, refresh_token_hash = NULL, updated_at = now()
       ${makeAdmin ? ", role = 'admin', disabled_at = NULL" : ""}
       WHERE LOWER(email) = LOWER($1) RETURNING id`,
      [email.trim(), passwordHash]
    );
    if (rows.length === 0) {
      throw new Error("There is no account with this email");
    }
    if (hasPhase0) {
      await revokeUserSessions(db, rows[0].id);
      await recordAudit(db, {
        userId: null,
        action: "user.password_reset",
        targetType: "user",
        targetId: rows[0].id,
        detail: { madeAdmin: makeAdmin },
      });
    }
  }, pool);
  return { password };
}

async function main() {
  const args = process.argv.slice(2);
  const email = args[args.indexOf("--email") + 1];
  if (!args.includes("--email") || !email || email.startsWith("--")) {
    throw new Error("Usage: resetPassword --email <email> [--make-admin]");
  }
  const chosen = process.env.SENTINEL_NEW_PASSWORD || undefined;
  const pool = new Pool({ connectionString: requireDatabaseUrl(), max: 1 });
  try {
    const { password } = await resetPassword(pool, { email, password: chosen, makeAdmin: args.includes("--make-admin") });
    console.log(chosen ? `Password changed for ${email}.` : `New password for ${email}, shown only once: ${password}`);
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`Failed: ${error.message}`);
    process.exit(1);
  });
}
