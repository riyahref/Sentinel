import bcrypt from "bcryptjs";
import request from "supertest";
import app from "../app";
import { pool } from "../config/db";
import { assertNoPublishedPassword, ensureFirstAdmin } from "../services/accountsService";
import { PUBLISHED_DEFAULT_PASSWORD, verifyPassword } from "../utils/passwords";
import { operator } from "./credentials";

const NEW_PASSWORD = "a-new-long-password";
const signIn = (password: string, email = operator.email) => request(app).post("/v1/auth/login").send({ email, password });
const storedUsers = async () => (await pool.query("SELECT email, role, password_hash FROM users ORDER BY email")).rows;

describe("First account", () => {
  const { SENTINEL_ADMIN_EMAIL, SENTINEL_ADMIN_PASSWORD } = process.env;
  let printed: string[];

  beforeEach(async () => {
    await pool.query("TRUNCATE users CASCADE");
    printed = [];
    jest.spyOn(process.stdout, "write").mockImplementation((text) => printed.push(String(text)) > 0);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    Object.assign(process.env, { SENTINEL_ADMIN_EMAIL, SENTINEL_ADMIN_PASSWORD });
  });

  it("is an admin with the configured password, which is not printed", async () => {
    await ensureFirstAdmin();
    const [user, ...others] = await storedUsers();
    expect(others).toEqual([]);
    expect(user).toMatchObject({ email: operator.email, role: "admin" });
    expect(await bcrypt.compare(operator.password, user.password_hash)).toBe(true);
    expect(printed.join("")).not.toContain(operator.password);
  });

  it("gets a random password, printed once, when none is configured", async () => {
    delete process.env.SENTINEL_ADMIN_PASSWORD;
    await ensureFirstAdmin();
    await ensureFirstAdmin();
    const passwords = [...printed.join("").matchAll(/password: (\S+)/g)].map((match) => match[1]);
    expect(passwords).toHaveLength(1);
    expect(passwords[0].length).toBeGreaterThanOrEqual(20);
    const [user] = await storedUsers();
    expect(await bcrypt.compare(passwords[0], user.password_hash)).toBe(true);
  });

  it.each([["short", "too-short"], ["the published default", PUBLISHED_DEFAULT_PASSWORD], ["a placeholder", "change-me-please"]])(
    "is refused with a password that is %s",
    async (_name, password) => {
      process.env.SENTINEL_ADMIN_PASSWORD = password;
      await expect(ensureFirstAdmin()).rejects.toThrow("SENTINEL_ADMIN_PASSWORD");
      expect(await storedUsers()).toEqual([]);
    }
  );

  it("is created once when several APIs start together", async () => {
    await Promise.all(Array.from({ length: 5 }, () => ensureFirstAdmin()));
    expect(await storedUsers()).toHaveLength(1);
  });

  it("is not created when any account exists", async () => {
    await pool.query("INSERT INTO users (email, password_hash) VALUES ('someone@sentinel.test', 'x')");
    await ensureFirstAdmin();
    expect(await storedUsers()).toHaveLength(1);
  });
});

describe("Published default password", () => {
  const useDefaultPassword = async () =>
    pool.query("UPDATE users SET password_hash = $1", [await bcrypt.hash(PUBLISHED_DEFAULT_PASSWORD, 10)]);

  it("stops a production start while any account still uses it", async () => {
    await assertNoPublishedPassword({ production: true });
    await useDefaultPassword();
    await expect(assertNoPublishedPassword({ production: true })).rejects.toThrow(operator.email);
  });

  it("only warns in development", async () => {
    await useDefaultPassword();
    await assertNoPublishedPassword({ production: false });
  });
});

describe("POST /v1/auth/password", () => {
  let token: string;
  beforeEach(async () => {
    token = (await signIn(operator.password)).body.accessToken;
  });
  const change = (body: object, authorization = `Bearer ${token}`) =>
    request(app).post("/v1/auth/password").set("Authorization", authorization).send(body);

  it("changes the password and records it without the password", async () => {
    const response = await change({ currentPassword: operator.password, newPassword: NEW_PASSWORD });
    expect(response.status).toBe(204);
    expect((await signIn(operator.password)).status).toBe(401);
    expect((await signIn(NEW_PASSWORD)).status).toBe(200);
    const { rows } = await pool.query("SELECT actor_type, actor_id, action, target_type, target_id, detail FROM audit_log");
    const { rows: users } = await pool.query("SELECT id FROM users");
    expect(rows).toEqual([
      { actor_type: "user", actor_id: users[0].id, action: "user.password_changed", target_type: "user", target_id: users[0].id, detail: {} },
    ]);
  });

  it.each([
    ["a wrong current password", { currentPassword: "wrong", newPassword: NEW_PASSWORD }],
    ["a new password under 12 characters", { currentPassword: operator.password, newPassword: "short-pass1" }],
    ["a new password bcrypt would cut off", { currentPassword: operator.password, newPassword: "é".repeat(37) }],
    ["the published default", { currentPassword: operator.password, newPassword: PUBLISHED_DEFAULT_PASSWORD }],
    ["a missing field", { newPassword: NEW_PASSWORD }],
  ])("refuses %s with 400 and keeps the old one", async (_name, body) => {
    const response = await change(body);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(response.status).toBe(400);
    expect((await signIn(operator.password)).status).toBe(200);
  });

  it.each([["the right", operator.password], ["a wrong", "wrong"]])(
    "a disabled account gets 401 with %s password and keeps the old one",
    async (_name, currentPassword) => {
      await pool.query("UPDATE users SET disabled_at = now()");
      const before = await storedUsers();
      expect((await change({ currentPassword, newPassword: NEW_PASSWORD })).status).toBe(401);
      expect(await storedUsers()).toEqual(before);
      expect((await pool.query("SELECT 1 FROM audit_log")).rows).toEqual([]);
    }
  );

  /** Commits `sql` while the request waits for the user's row, so after it has checked the password. */
  async function changeWhile(sql: string, values: unknown[] = []) {
    const other = await pool.connect();
    try {
      await other.query("BEGIN");
      await other.query(sql, values);
      const response = change({ currentPassword: operator.password, newPassword: NEW_PASSWORD }).then((result) => result);
      const waiting = "SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'";
      while ((await pool.query(waiting)).rowCount === 0) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await other.query("COMMIT");
      return await response;
    } finally {
      other.release();
    }
  }

  it("an account disabled during the change gets 401 and keeps the old password", async () => {
    const before = await storedUsers();
    expect((await changeWhile("UPDATE users SET disabled_at = now()")).status).toBe(401);
    expect(await storedUsers()).toEqual(before);
  });

  it("doesn't overwrite a password that was changed or reset in the meantime", async () => {
    const reset = await bcrypt.hash("set-by-someone-else", 10);
    const response = await changeWhile("UPDATE users SET password_hash = $1", [reset]);
    expect(response.body.error?.code).toBe("VALIDATION_ERROR");
    expect((await storedUsers())[0].password_hash).toBe(reset);
  });

  it("needs a login", async () => {
    expect((await change({ currentPassword: operator.password, newPassword: NEW_PASSWORD }, "")).status).toBe(401);
  });
});

it("many password checks at once don't keep the API from doing other work", async () => {
  const hash = await bcrypt.hash("x", 10);
  let longestPause = 0;
  let last = Date.now();
  const timer = setInterval(() => {
    longestPause = Math.max(longestPause, Date.now() - last);
    last = Date.now();
  }, 5);
  const results = await Promise.all(Array.from({ length: 20 }, (_, n) => verifyPassword(n === 0 ? "x" : "y", hash)));
  clearInterval(timer);
  expect(results).toEqual([true, ...Array(19).fill(false)]);
  expect(longestPause).toBeLessThan(500);
}, 30_000);
