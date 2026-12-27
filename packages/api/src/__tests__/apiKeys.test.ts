import { randomUUID } from "crypto";
import request from "supertest";
import app from "../app";
import { pool } from "../config/db";
import { hashApiKey } from "../utils/crypto";
import { signInAs } from "./credentials";

let admin: Record<string, string>;
let userId: string;
let serviceId: string;
let firstKey: string;

beforeEach(async () => {
  const signedIn = await signInAs("admin");
  admin = signedIn.headers;
  userId = signedIn.id;
  const created = await request(app).post("/v1/services").set(admin).send({ name: "Shop", url: "http://not-registered.invalid/" }).expect(201);
  ({ id: serviceId, apiKey: firstKey } = created.body);
});

const report = async (key: string) =>
  (await request(app).post("/v1/errors").set("X-Sentinel-Key", key).send({ message: "x", environment: "test" })).status;
const list = async () => (await request(app).get(`/v1/services/${serviceId}/api-keys`).set(admin).expect(200)).body;
const create = (body: object = { name: "next", scopes: ["errors:write"] }) =>
  request(app).post(`/v1/services/${serviceId}/api-keys`).set(admin).send(body);
const revoke = (id: string) => request(app).delete(`/v1/api-keys/${id}`).set(admin);
const storedHash = async () => (await pool.query("SELECT api_key_hash FROM services WHERE id = $1", [serviceId])).rows[0].api_key_hash;

it("both keys work during a rotation, and only the new one after it", async () => {
  const { body, status, headers } = await create();
  expect(status).toBe(201);
  expect(headers["cache-control"]).toBe("no-store");
  expect(body).toMatchObject({ name: "next", scopes: ["errors:write"], last_used_at: null, revoked_at: null });
  expect(await report(firstKey)).toBe(201);
  expect(await report(body.key)).toBe(201);

  const old = (await list()).find(({ name }: { name: string }) => name === "default");
  await revoke(old.id).expect(204);
  expect(await report(firstKey)).toBe(401);
  expect(await report(body.key)).toBe(201);
  // The previous release looks here, so going back must not bring the old key to life.
  expect(await storedHash()).toBeNull();
});

it("revoking another key leaves the one for the previous release alone", async () => {
  const { body } = await create();
  await revoke(body.id).expect(204);
  expect(await storedHash()).toBe(hashApiKey(firstKey));
  expect(await report(firstKey)).toBe(201);
});

it("shows a key once, and never a hash", async () => {
  const { body } = await create();
  const text = JSON.stringify(await list());
  expect(text).not.toContain(body.key);
  expect(text).not.toContain(hashApiKey(body.key));
  expect(JSON.stringify(body)).not.toContain(hashApiKey(body.key));
  const { rows } = await pool.query("SELECT action, actor_id, detail FROM audit_log WHERE target_type = 'api_key' ORDER BY id");
  expect(JSON.stringify(rows)).not.toContain(body.key);
  expect(rows).toEqual([{ action: "api_key.created", actor_id: userId, detail: { serviceId, name: "next", scopes: ["errors:write"] } }]);
});

it("revoking twice is harmless and recorded once", async () => {
  const { body } = await create();
  await revoke(body.id).expect(204);
  const [first] = await list();
  await revoke(body.id).expect(204);
  expect((await list())[0].revoked_at).toBe(first.revoked_at);
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'api_key.revoked'");
  expect(rows[0].n).toBe(1);
});

it("a key without the scope for errors is refused", async () => {
  const { body } = await create({ name: "deploys", scopes: ["deploys:write"] });
  expect(await report(body.key)).toBe(401);
});

it("notes when a key was used, at most once a minute", async () => {
  const lastUse = async () => (await list())[0].last_used_at;
  expect(await lastUse()).toBeNull();
  await report(firstKey);
  const first = await lastUse();
  expect(Date.now() - Date.parse(first)).toBeLessThan(10_000);
  await report(firstKey);
  expect(await lastUse()).toBe(first);
  await pool.query("UPDATE service_api_keys SET last_used_at = now() - interval '2 minutes'");
  await report(firstKey);
  expect(Date.now() - Date.parse(await lastUse())).toBeLessThan(10_000);
});

it.each([
  [{}],
  [{ name: "", scopes: ["errors:write"] }],
  [{ name: "x".repeat(101), scopes: ["errors:write"] }],
  [{ name: "x", scopes: [] }],
  [{ name: "x", scopes: ["admin"] }],
  [{ name: "x", scopes: ["errors:write", "errors:write"] }],
])("refuses %j", async (body) => {
  expect((await create(body)).status).toBe(400);
});

it("answers 404 for an unknown service or key, and 400 for a malformed id", async () => {
  const scopes = ["errors:write"];
  await request(app).get(`/v1/services/${randomUUID()}/api-keys`).set(admin).expect(404);
  await request(app).post(`/v1/services/${randomUUID()}/api-keys`).set(admin).send({ name: "x", scopes }).expect(404);
  await revoke(randomUUID()).expect(404);
  await revoke("nonsense").expect(400);
});
