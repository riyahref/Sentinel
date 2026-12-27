import bcrypt from "bcryptjs";
import { Pool } from "pg";
import { runMigrations } from "../../db/migrate";
import { applyWithoutHistory, createTestDatabase, migrationFiles } from "../../db/__tests__/testDatabase";
import { resetPassword } from "../resetPassword";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let pool: Pool;

beforeEach(async () => {
  database = await createTestDatabase();
  pool = database.pool;
});
afterEach(() => database.drop());

const EMAIL = "operator@sentinel.test";
const addUser = () => pool.query("INSERT INTO users (email, password_hash, refresh_token_hash) VALUES ($1, 'old', 'old')", [EMAIL]);
const user = async () => (await pool.query("SELECT * FROM users")).rows[0];

describe("on the schema before Phase 0, because it must run before the upgrade", () => {
  beforeEach(async () => {
    await applyWithoutHistory(pool, migrationFiles().filter((file) => file < "007"));
    await addUser();
  });

  it("sets a generated password and ends the old session", async () => {
    const { password } = await resetPassword(pool, { email: EMAIL.toUpperCase() });
    expect(await bcrypt.compare(password, (await user()).password_hash)).toBe(true);
    expect((await user()).refresh_token_hash).toBeNull();
  });

  it("explains that making an admin needs the migration first", async () => {
    await expect(resetPassword(pool, { email: EMAIL, makeAdmin: true })).rejects.toThrow("migration");
    expect((await user()).password_hash).toBe("old");
  });
});

describe("on the current schema", () => {
  beforeEach(async () => {
    await runMigrations(pool);
    await addUser();
  });

  it("sets the given password and records it", async () => {
    const { password } = await resetPassword(pool, { email: EMAIL, password: "a-chosen-password" });
    expect(password).toBe("a-chosen-password");
    expect(await bcrypt.compare(password, (await user()).password_hash)).toBe(true);
    expect((await user()).role).toBe("viewer");
    const { rows } = await pool.query("SELECT actor_type, action, target_id, detail FROM audit_log");
    expect(rows).toEqual([
      { actor_type: "system", action: "user.password_reset", target_id: (await user()).id, detail: { madeAdmin: false } },
    ]);
  });

  it("restores an admin, also from a disabled account", async () => {
    await pool.query("UPDATE users SET disabled_at = now()");
    await resetPassword(pool, { email: EMAIL, makeAdmin: true });
    expect(await user()).toMatchObject({ role: "admin", disabled_at: null });
  });

  it.each([["an unknown account", { email: "nobody@sentinel.test" }], ["a short password", { email: EMAIL, password: "short" }]])(
    "refuses %s",
    async (_name, options) => {
      await expect(resetPassword(pool, options)).rejects.toThrow();
      expect((await user()).password_hash).toBe("old");
    }
  );
});
