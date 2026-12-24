import { createHash } from "crypto";
import request from "supertest";
import app from "../app";
import { pool } from "../config/db";
import { logger } from "../config/logger";
import { redis } from "../config/redis";
import { resetPassword } from "../scripts/resetPassword";
import { operator, signInAs } from "./credentials";

const ORIGIN = "http://localhost:3001";
const NEW_PASSWORD = "a-new-long-password";

interface Reply {
  status: number;
  token?: string;
  cookie?: string;
  code?: string;
  accessToken?: string;
}

function read(response: request.Response): Reply {
  const cookie = ([] as string[]).concat(response.headers["set-cookie"] ?? []).find((value) => value.startsWith("sentinel_refresh="));
  return {
    status: response.status,
    cookie,
    token: cookie?.split(";")[0].split("=")[1] || undefined,
    code: response.body?.error?.code,
    accessToken: response.body?.accessToken,
  };
}

const signIn = async (password = operator.password) =>
  read(await request(app).post("/v1/auth/login").send({ email: operator.email, password }));

const send = (path: string, token?: string, origin: string | null = ORIGIN) => {
  const call = request(app).post(path);
  if (origin) call.set("Origin", origin);
  if (token) call.set("Cookie", `sentinel_refresh=${token}`);
  return call;
};
const refresh = async (token?: string, origin?: string | null) => read(await send("/v1/auth/refresh", token, origin));
const logout = async (token?: string, origin?: string | null) => read(await send("/v1/auth/logout", token, origin));

const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");
/** Moves a session's times into the past, as if the given time had gone by. */
const age = (interval: string, token?: string) =>
  pool.query(
    `UPDATE sessions SET created_at = created_at - $1::interval, expires_at = expires_at - $1::interval, rotated_at = rotated_at - $1::interval
     WHERE $2::text IS NULL OR token_hash = $2`,
    [interval, token ? hashOf(token) : null]
  );

afterEach(() => jest.restoreAllMocks());

describe("Login", () => {
  it("puts the refresh token into a protected cookie only", async () => {
    const response = await request(app).post("/v1/auth/login").send(operator);
    const { cookie, token } = read(response);
    expect(Object.keys(response.body).sort()).toEqual(["accessToken", "user"]);
    const attributes = cookie!.split("; ").slice(1);
    expect(attributes).toEqual(expect.arrayContaining(["HttpOnly", "Secure", "SameSite=Strict", "Path=/v1/auth", `Max-Age=${7 * 86_400}`]));
    expect(token!.length).toBeGreaterThanOrEqual(43);
  });

  it("stores only a hash of the token", async () => {
    const { token } = await signIn();
    const { rows } = await pool.query("SELECT * FROM sessions");
    expect(rows).toHaveLength(1);
    expect(rows[0].token_hash).toBe(hashOf(token!));
    expect(JSON.stringify(rows)).not.toContain(token);
  });
});

describe("Refresh", () => {
  it("replaces the token and returns an access token that works", async () => {
    const first = await signIn();
    const second = await refresh(first.token);
    expect(second.status).toBe(200);
    expect(second.token).toBeDefined();
    expect(second.token).not.toBe(first.token);
    expect(second.accessToken).not.toBe(first.accessToken);
    const list = await request(app).get("/v1/services").set("Authorization", `Bearer ${second.accessToken}`);
    expect(list.status).toBe(200);
    expect((await refresh(second.token)).status).toBe(200);
  });

  it("E2: a stolen token that is used after its owner refreshed ends the whole session", async () => {
    const warn = jest.spyOn(logger, "warn").mockImplementation(() => undefined);
    const stolen = await signIn();
    const owner = await refresh(stolen.token);
    await age("31 seconds");
    expect(await refresh(stolen.token)).toMatchObject({ status: 401, code: "UNAUTHORIZED", accessToken: undefined });
    expect((await refresh(owner.token)).status).toBe(401);
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ event: "refresh_token_reuse" }), expect.any(String));
  });

  it("E2: within 30 seconds the old token gives an access token only, so a thief can't start a second chain", async () => {
    const first = await signIn();
    const second = await refresh(first.token);
    const late = await refresh(first.token);
    expect(late).toMatchObject({ status: 200, token: undefined, accessToken: expect.any(String) });
    expect((await refresh(second.token)).status).toBe(200);
  });

  it("parallel requests with one token rotate it once and all succeed", async () => {
    const { token } = await signIn();
    const replies = await Promise.all(Array.from({ length: 10 }, () => refresh(token)));
    expect(replies.every((reply) => reply.status === 200 && reply.accessToken)).toBe(true);
    expect(replies.filter((reply) => reply.token)).toHaveLength(1);
    expect((await pool.query("SELECT 1 FROM sessions")).rowCount).toBe(2);
  });

  it("a reuse at the same moment as a rotation leaves no usable token", async () => {
    jest.spyOn(logger, "warn").mockImplementation(() => undefined);
    for (let round = 0; round < 10; round++) {
      await redis.flushdb(); // Resets the login limit.
      await pool.query("DELETE FROM sessions");
      const first = await signIn();
      const second = await refresh(first.token);
      await age("31 seconds", first.token);
      const [, rotated] = await Promise.all([refresh(first.token), refresh(second.token)]);
      const { rowCount } = await pool.query("SELECT 1 FROM sessions WHERE revoked_at IS NULL");
      expect(rowCount).toBe(0);
      if (rotated.token) expect((await refresh(rotated.token)).status).toBe(401);
    }
  }, 30_000);

  it("lasts 7 days without use, and starts again with each refresh", async () => {
    const first = await signIn();
    await age("6 days 23 hours");
    const second = await refresh(first.token);
    expect(second.status).toBe(200);
    await age("6 days 23 hours");
    const third = await refresh(second.token);
    expect(third.status).toBe(200);
    await age("7 days 1 minute");
    expect((await refresh(third.token)).status).toBe(401);
  });

  it("ends 30 days after signing in, however often it is used", async () => {
    let current = await signIn();
    for (let day = 5; day <= 25; day += 5) {
      await age("5 days");
      current = await refresh(current.token);
      expect(current.status).toBe(200);
    }
    // 25 days have gone by, so the cookie is limited to the 5 that are left.
    const maxAge = Number(/Max-Age=(\d+)/.exec(current.cookie!)![1]);
    expect(maxAge).toBeLessThanOrEqual(5 * 86_400);
    expect(maxAge).toBeGreaterThan(4.9 * 86_400);
    await age("5 days 1 minute");
    expect((await refresh(current.token)).status).toBe(401);
  });

  it.each([["no cookie", undefined], ["an unknown token", "x".repeat(43)]])("refuses %s", async (_name, token) => {
    expect(await refresh(token)).toMatchObject({ status: 401, code: "UNAUTHORIZED" });
  });

  it("no longer accepts a token in the body", async () => {
    const { token } = await signIn();
    const response = await send("/v1/auth/refresh").send({ refreshToken: token });
    expect(response.status).toBe(401);
  });

  it("picks up a changed role and refuses a disabled account", async () => {
    const { id, email } = await signInAs("viewer");
    const first = read(await request(app).post("/v1/auth/login").send({ email, password: operator.password }));
    await pool.query("UPDATE users SET role = 'admin' WHERE id = $1", [id]);
    const second = await refresh(first.token);
    const users = await request(app).get("/v1/users").set("Authorization", `Bearer ${second.accessToken}`);
    expect(users.status).toBe(200);
    await pool.query("UPDATE users SET disabled_at = now() WHERE id = $1", [id]);
    expect((await refresh(second.token)).status).toBe(401);
  });
});

describe("Origin", () => {
  it.each([["another site", "https://evil.example"], ["the null origin", "null"], ["no origin", null]])(
    "refresh and logout refuse %s and keep the session",
    async (_name, origin) => {
      const { token } = await signIn();
      expect(await refresh(token, origin)).toMatchObject({ status: 403, code: "FORBIDDEN" });
      expect(await logout(token, origin)).toMatchObject({ status: 403, code: "FORBIDDEN" });
      expect((await refresh(token)).status).toBe(200);
    }
  );
});

describe("Logout", () => {
  it("ends the session, clears the cookie and is safe to repeat", async () => {
    const other = await signIn();
    const first = await signIn();
    const second = await refresh(first.token);
    const reply = await logout(second.token);
    expect(reply.status).toBe(204);
    expect(reply.cookie).toMatch(/^sentinel_refresh=;.*Path=\/v1\/auth;.*Expires=Thu, 01 Jan 1970/);
    // The token rotated a moment ago is inside its grace period, but its session has ended.
    for (const token of [first.token, second.token]) expect((await refresh(token)).status).toBe(401);
    expect((await logout(second.token)).status).toBe(204);
    expect((await logout()).status).toBe(204);
    expect((await refresh(other.token)).status).toBe(200);
  });
});

describe("Ending sessions", () => {
  it("a password change ends the other sessions and keeps this one", async () => {
    const other = await signIn();
    const current = await signIn();
    const response = await send("/v1/auth/password", current.token)
      .set("Authorization", `Bearer ${current.accessToken}`)
      .send({ currentPassword: operator.password, newPassword: NEW_PASSWORD });
    expect(response.status).toBe(204);
    expect((await refresh(other.token)).status).toBe(401);
    expect((await refresh(current.token)).status).toBe(200);
  });

  it("disabling an account ends its sessions for good", async () => {
    const admin = await signInAs("admin");
    const user = await signInAs("viewer");
    const session = read(await request(app).post("/v1/auth/login").send({ email: user.email, password: operator.password }));
    const change = (body: object) => request(app).patch(`/v1/users/${user.id}`).set(admin.headers).send(body);
    await change({ disabled: true });
    await change({ disabled: false });
    expect((await refresh(session.token)).status).toBe(401);
  });

  it("the reset script ends all sessions of the account", async () => {
    const session = await signIn();
    await resetPassword(pool, { email: operator.email, password: NEW_PASSWORD });
    expect((await refresh(session.token)).status).toBe(401);
    expect((await signIn(NEW_PASSWORD)).status).toBe(200);
  });
});

it("signing in removes the account's sessions that ended by themselves, and no others", async () => {
  await signIn();
  await age("8 days");
  const other = await signInAs("viewer");
  const live = await signIn();
  await refresh(live.token);
  await signIn();
  const { rows } = await pool.query("SELECT user_id = $1 AS other, count(*)::int FROM sessions GROUP BY 1 ORDER BY 1", [other.id]);
  expect(rows).toEqual([{ other: false, count: 3 }, { other: true, count: 1 }]);
});
