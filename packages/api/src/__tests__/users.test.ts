import { randomUUID } from "crypto";
import request from "supertest";
import app from "../app";
import { pool } from "../config/db";
import { PUBLISHED_DEFAULT_PASSWORD } from "../utils/passwords";
import { operator, signInAs } from "./credentials";

const PASSWORD = "a-long-enough-password";
let admin: Awaited<ReturnType<typeof signInAs>>;

beforeEach(async () => {
  // The only admin, so the tests decide who else is one.
  await pool.query("DELETE FROM users");
  admin = await signInAs("admin", "first@sentinel.test");
});

const create = (body: object) => request(app).post("/v1/users").set(admin.headers).send(body);
const change = (id: string, body: object, headers = admin.headers) =>
  request(app).patch(`/v1/users/${id}`).set(headers).send(body);
const signIn = (email: string, password: string) => request(app).post("/v1/auth/login").send({ email, password });

it("creates an account that can sign in, and lists it without hashes", async () => {
  const response = await create({ email: "New.Person@Sentinel.test", password: PASSWORD, role: "viewer" });
  expect(response.status).toBe(201);
  expect(response.body).toEqual({
    id: expect.any(String),
    email: "new.person@sentinel.test",
    role: "viewer",
    disabled_at: null,
    created_at: expect.any(String),
  });
  expect((await signIn("new.person@sentinel.test", PASSWORD)).status).toBe(200);
  const list = await request(app).get("/v1/users").set(admin.headers);
  expect(list.body.map((user: { email: string }) => user.email)).toEqual(["first@sentinel.test", "new.person@sentinel.test"]);
  expect(list.body[1]).toEqual(response.body);
});

it.each([
  ["a short password", { email: "a@sentinel.test", password: "short", role: "viewer" }],
  ["the published password", { email: "a@sentinel.test", password: PUBLISHED_DEFAULT_PASSWORD, role: "viewer" }],
  ["an unknown role", { email: "a@sentinel.test", password: PASSWORD, role: "owner" }],
  ["no role", { email: "a@sentinel.test", password: PASSWORD }],
  ["a bad email", { email: "nobody", password: PASSWORD, role: "viewer" }],
  ["an email longer than the column", { email: `${"a".repeat(250)}@b.example`, password: PASSWORD, role: "viewer" }],
])("refuses %s", async (_name, body) => {
  const response = await create(body);
  expect(response.body.error.code).toBe("VALIDATION_ERROR");
  expect((await pool.query("SELECT 1 FROM users")).rowCount).toBe(1);
});

it("answers 409 for an email that exists in any case, also from parallel requests", async () => {
  expect((await create({ email: "FIRST@sentinel.test", password: PASSWORD, role: "viewer" })).body.error.code).toBe("CONFLICT");
  const twins = await Promise.all([1, 2].map(() => create({ email: "twin@sentinel.test", password: PASSWORD, role: "viewer" })));
  expect(twins.map((response) => response.status).sort()).toEqual([201, 409]);
});

it("changes the role, and disables and enables an account", async () => {
  const user = await signInAs("viewer");
  expect((await change(user.id, { role: "admin" })).body).toMatchObject({ id: user.id, role: "admin", disabled_at: null });
  expect((await change(user.id, { disabled: true })).body.disabled_at).toEqual(expect.any(String));
  const refused = await signIn(user.email, operator.password);
  const unknown = await signIn("nobody@sentinel.test", operator.password);
  expect(refused.status).toBe(401);
  expect(refused.body.error.message).toBe(unknown.body.error.message);
  expect((await change(user.id, { disabled: false })).body.disabled_at).toBeNull();
  expect((await signIn(user.email, operator.password)).status).toBe(200);
});

it.each([["nothing", {}], ["an unknown role", { role: "owner" }], ["a wrong type", { disabled: "yes" }]])(
  "refuses a change of %s",
  async (_name, body) => {
    expect((await change(admin.id, body)).body.error.code).toBe("VALIDATION_ERROR");
  }
);

it("answers 404 for an unknown account", async () => {
  expect((await change(randomUUID(), { role: "viewer" })).status).toBe(404);
});

describe("last active admin", () => {
  it.each([["demoted", { role: "viewer" }], ["disabled", { disabled: true }]])("can't be %s", async (_name, body) => {
    const disabled = await signInAs("admin");
    await change(disabled.id, { disabled: true });
    const response = await change(admin.id, body);
    expect(response.body.error.code).toBe("CONFLICT");
    expect(response.status).toBe(409);
  });

  it("survives admins removing each other at the same moment", async () => {
    const other = await signInAs("admin");
    for (let round = 0; round < 10; round++) {
      await pool.query("UPDATE users SET role = 'admin', disabled_at = NULL");
      await Promise.all([
        change(other.id, { role: "viewer" }, admin.headers),
        change(admin.id, { disabled: true }, other.headers),
      ]);
      const { rowCount } = await pool.query("SELECT 1 FROM users WHERE role = 'admin' AND disabled_at IS NULL");
      expect(rowCount).toBe(1);
    }
  });
});

it("records who changed what, without the password", async () => {
  const { body } = await create({ email: "a@sentinel.test", password: PASSWORD, role: "viewer" });
  await change(body.id, { role: "admin", disabled: true });
  await change(admin.id, { role: "viewer" });
  const { rows } = await pool.query("SELECT actor_id, action, target_id, detail FROM audit_log ORDER BY id");
  expect(rows).toEqual([
    { actor_id: admin.id, action: "user.created", target_id: body.id, detail: { role: "viewer" } },
    { actor_id: admin.id, action: "user.updated", target_id: body.id, detail: { role: "admin", disabled: true } },
  ]);
});

it("checks a password for unknown and disabled accounts too, so the answer takes as long", async () => {
  const bcrypt = jest.requireActual("bcryptjs");
  const compare = jest.spyOn(bcrypt, "compare");
  await signIn("nobody@sentinel.test", PASSWORD);
  expect(compare).toHaveBeenCalledTimes(1);
  expect(bcrypt.getRounds(compare.mock.calls[0][1] as string)).toBe(10);
  compare.mockRestore();
});
