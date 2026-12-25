import { randomBytes, randomUUID } from "crypto";
import request from "supertest";
import app from "../app";
import { pool } from "../config/db";
import { hashApiKey } from "../utils/crypto";
import { signInAs } from "./credentials";

let admin: Awaited<ReturnType<typeof signInAs>>;
let viewer: Awaited<ReturnType<typeof signInAs>>;
let shop: string;

const addService = async (name: string): Promise<string> =>
  (await pool.query("INSERT INTO services (name, url) VALUES ($1, 'http://not-registered.invalid/') RETURNING id", [name])).rows[0].id;

async function addKey(serviceId: string, ...scopes: string[]): Promise<string> {
  const key = randomBytes(16).toString("hex");
  await pool.query("INSERT INTO service_api_keys (service_id, name, key_hash, scopes) VALUES ($1, 'ci', $2, $3)", [serviceId, hashApiKey(key), scopes]);
  return key;
}

const audited = async () => (await pool.query("SELECT actor_id, action, target_id, detail FROM audit_log ORDER BY id")).rows;

/** Follows the cursor to the end. */
async function allPages(url: string): Promise<string[]> {
  const seen: string[] = [];
  let cursor: string | undefined;
  do {
    const page: request.Response = await request(app).get(cursor ? `${url}&before=${encodeURIComponent(cursor)}` : url).set(viewer.headers).expect(200);
    seen.push(...page.body.map(({ id }: { id: string }) => id));
    cursor = page.headers["x-next-cursor"];
  } while (cursor);
  return seen;
}

beforeEach(async () => {
  admin = await signInAs("admin");
  viewer = await signInAs("viewer");
  shop = await addService("Shop");
});

describe("POST /v1/deploys", () => {
  const deploy = { version: "2026.12.23-1", commitSha: "db6ba4f", summary: "Add checkout retry", deployedAt: "2026-12-23T10:00:00Z" };
  const send = (key: string, body: object) => request(app).post("/v1/deploys").set("X-Sentinel-Key", key).send(body);

  it("stores a deploy once, also when the pipeline repeats its call", async () => {
    const key = await addKey(shop, "deploys:write");
    const first = await send(key, deploy);
    expect([first.status, first.body]).toEqual([201, {
      id: expect.any(String), service_id: shop, version: "2026.12.23-1", commit_sha: "db6ba4f", summary: "Add checkout retry",
      deployed_at: "2026-12-23T10:00:00.000Z", created_at: expect.any(String),
    }]);
    // The same moment, written differently.
    const again = await send(key, { ...deploy, deployedAt: "2026-12-23T11:00:00+01:00", summary: "Another text" });
    expect([again.status, again.body]).toEqual([200, first.body]);
    expect((await send(key, { ...deploy, version: "2" })).status).toBe(201);
  });

  it("needs only a version, and uses the current time", async () => {
    const { body } = await send(await addKey(shop, "deploys:write"), { version: "1" }).expect(201);
    expect(body).toMatchObject({ commit_sha: null, summary: null });
    expect(Math.abs(Date.parse(body.deployed_at) - Date.now())).toBeLessThan(10_000);
  });

  it("refuses a key without the scope, a revoked key and no key, and such a key still can't report errors", async () => {
    const errorsOnly = await addKey(shop, "errors:write");
    const deploysOnly = await addKey(shop, "deploys:write");
    const revoked = await addKey(shop, "deploys:write");
    await pool.query("UPDATE service_api_keys SET revoked_at = now() WHERE key_hash = $1", [hashApiKey(revoked)]);
    for (const key of [errorsOnly, revoked, "nonsense"]) expect((await send(key, deploy)).status).toBe(401);
    expect((await request(app).post("/v1/errors").set("X-Sentinel-Key", deploysOnly).send({ message: "x" })).status).toBe(401);
    expect((await request(app).post("/v1/errors").set("X-Sentinel-Key", errorsOnly).send({ message: "x" })).status).toBe(201);
    expect((await pool.query("SELECT 1 FROM deploys")).rowCount).toBe(0);
  });

  it.each([
    {}, { version: "" }, { version: "x".repeat(101) }, { version: "1", commitSha: "main" }, { version: "1", summary: "x".repeat(501) },
    { version: "1", deployedAt: "yesterday" }, { version: "1", deployedAt: new Date(Date.now() + 6 * 60_000).toISOString() }, { version: "a\0b" },
  ])("refuses %j", async (body) => {
    const response = await send(await addKey(shop, "deploys:write"), body);
    expect([response.status, response.body.error.code]).toEqual([400, "VALIDATION_ERROR"]);
  });

  it("accepts a clock that is a little ahead", async () => {
    await send(await addKey(shop, "deploys:write"), { version: "1", deployedAt: new Date(Date.now() + 4 * 60_000).toISOString() }).expect(201);
  });

  it("limits one service to 30 a minute", async () => {
    const key = await addKey(shop, "deploys:write");
    const statuses = await Promise.all(Array.from({ length: 35 }, async (_, n) => (await send(key, { version: String(n) })).status));
    expect(statuses.filter((status) => status === 201).length).toBeGreaterThanOrEqual(30);
    expect(statuses).toContain(429);
  });
});

describe("GET /v1/services/:id/deploys", () => {
  it("lists one service newest first, in pages", async () => {
    await pool.query("INSERT INTO deploys (service_id, version, deployed_at) SELECT $1, n::text, '2026-01-01T00:00:00.123456Z' FROM generate_series(1, 6) n", [shop]);
    await pool.query("INSERT INTO deploys (service_id, version, deployed_at) VALUES ($1, 'latest', now()), ($2, 'elsewhere', now())", [shop, await addService("Blog")]);
    const { body } = await request(app).get(`/v1/services/${shop}/deploys`).set(viewer.headers).expect(200);
    expect([body.length, body[0].version]).toEqual([7, "latest"]);
    const seen = await allPages(`/v1/services/${shop}/deploys?limit=2`);
    expect([seen.length, new Set(seen).size]).toEqual([7, 7]);
  });

  it("refuses bad input and unknown services", async () => {
    const get = (path: string) => request(app).get(`/v1/services/${path}`).set(viewer.headers);
    for (const query of ["limit=0", "limit=101", "limit=x", "before=x"]) expect((await get(`${shop}/deploys?${query}`)).status).toBe(400);
    expect([(await get("x/deploys")).status, (await get(`${randomUUID()}/deploys`)).status]).toEqual([400, 404]);
  });
});

describe("/v1/services/:id/dependencies", () => {
  const put = (id: string, dependsOn: unknown, user = admin) => request(app).put(`/v1/services/${id}/dependencies`).set(user.headers).send({ dependsOn });

  it("replaces the list and records who did it", async () => {
    const [payments, mail] = [await addService("Payments"), await addService("Mail")];
    expect((await put(shop, [payments, mail]).expect(200)).body).toEqual({ dependsOn: [{ id: mail, name: "Mail" }, { id: payments, name: "Payments" }] });
    await put(shop, [payments]).expect(200);
    const read = await request(app).get(`/v1/services/${shop}/dependencies`).set(viewer.headers).expect(200);
    expect(read.body).toEqual({ dependsOn: [{ id: payments, name: "Payments" }] });
    expect((await put(shop, []).expect(200)).body).toEqual({ dependsOn: [] });
    expect((await audited())[1]).toEqual({ actor_id: admin.id, action: "service.dependencies_changed", target_id: shop, detail: { dependsOn: [payments] } });
  });

  it("refuses viewers, itself, unknown services, repeats and more than 20, and changes nothing", async () => {
    const payments = await addService("Payments");
    await put(shop, [payments]).expect(200);
    expect((await put(shop, [], viewer)).status).toBe(403);
    for (const list of [[shop], [shop.toUpperCase()], [randomUUID()], [payments, payments], ["x"], "x", undefined, Array.from({ length: 21 }, randomUUID)]) {
      expect((await put(shop, list)).status).toBe(400);
    }
    expect([(await put(randomUUID(), [payments])).status, (await put("x", [])).status]).toEqual([404, 400]);
    expect((await pool.query("SELECT depends_on_id FROM service_dependencies")).rows).toEqual([{ depends_on_id: payments }]);
  });
});

describe("/v1/runbooks", () => {
  const book = { title: "Database is out of connections", bodyMd: "## Check the pool\nLook at pg_stat_activity.", ruleTypes: ["consecutive_failures"], serviceIds: [] as string[] };
  const call = (method: "get" | "post" | "put" | "delete", path = "", body?: object, user = admin) => request(app)[method](`/v1/runbooks${path}`).set(user.headers).send(body);

  it("creates, reads, changes and deletes one, and records it", async () => {
    const created = await call("post", "", { ...book, serviceIds: [shop] }).expect(201);
    const { id } = created.body;
    expect(created.body).toEqual({ id, title: book.title, body_md: book.bodyMd, rule_types: ["consecutive_failures"], service_ids: [shop], version: 1, updated_at: expect.any(String) });
    expect((await call("get", `/${id}`, undefined, viewer).expect(200)).body).toEqual(created.body);
    const changed = await call("put", `/${id}`, { ...book, title: "Changed", version: 1 }).expect(200);
    expect(changed.body).toMatchObject({ title: "Changed", version: 2, service_ids: [] });
    const stale = await call("put", `/${id}`, { ...book, title: "Too late", version: 1 });
    expect([stale.status, stale.body.error.code]).toEqual([409, "CONFLICT"]);
    await call("delete", `/${id}`).expect(204);
    expect((await call("get", `/${id}`)).status).toBe(404);
    expect((await audited()).map(({ action }) => action)).toEqual(["runbook.created", "runbook.updated", "runbook.deleted"]);
  });

  it("only one of two changes based on the same version wins", async () => {
    const { id } = (await call("post", "", book)).body;
    const statuses = await Promise.all(["a", "b"].map(async (title) => (await call("put", `/${id}`, { ...book, title, version: 1 })).status));
    expect(statuses.sort()).toEqual([200, 409]);
  });

  it("searches title and text, best match first, and lists without the text", async () => {
    await call("post", "", book);
    await call("post", "", { ...book, title: "Certificates", bodyMd: "Renew them. A database is not involved." });
    await call("post", "", { ...book, title: "Mail", bodyMd: "Restart it." });
    const search = async (q: string) => (await call("get", `?q=${encodeURIComponent(q)}`, undefined, viewer).expect(200)).body.map((row: any) => row.title);
    expect(await search("database")).toEqual([book.title, "Certificates"]);
    expect(await search("no such words")).toEqual([]);
    // Characters with a meaning in tsquery must not become an error.
    expect(await search("a & | ! ( :* '")).toEqual([]);
    expect((await call("get")).body[0]).not.toHaveProperty("body_md");
  });

  it("pages through all of them", async () => {
    await pool.query("INSERT INTO runbooks (title, body_md, updated_at) SELECT n::text, 'x', '2026-01-01T00:00:00.123456Z' FROM generate_series(1, 7) n");
    const seen = await allPages("/v1/runbooks?limit=2");
    expect([seen.length, new Set(seen).size]).toEqual([7, 7]);
  });

  it("refuses viewers, bad input and unknown IDs", async () => {
    const { id } = (await call("post", "", book)).body;
    expect([(await call("post", "", book, viewer)).status, (await call("put", `/${id}`, { ...book, version: 1 }, viewer)).status, (await call("delete", `/${id}`, undefined, viewer)).status]).toEqual([403, 403, 403]);
    for (const wrong of [{ title: "" }, { title: "x".repeat(201) }, { bodyMd: "" }, { bodyMd: "x".repeat(50_001) }, { ruleTypes: ["cpu"] }, { serviceIds: ["x"] }, { serviceIds: [randomUUID()] }]) {
      expect((await call("post", "", { ...book, ...wrong })).status).toBe(400);
      expect((await call("put", `/${id}`, { ...book, version: 1, ...wrong })).status).toBe(400);
    }
    expect((await call("put", `/${id}`, book)).status).toBe(400);
    for (const query of ["limit=0", "limit=101", "before=x", "q=", `q=a&before=2026-01-01T00:00:00.000000Z_${id}`]) expect((await call("get", `?${query}`)).status).toBe(400);
    expect([(await call("get", "/x")).status, (await call("put", `/${randomUUID()}`, { ...book, version: 1 })).status, (await call("delete", `/${randomUUID()}`)).status]).toEqual([400, 404, 404]);
    expect((await call("get", `/${id}`)).body.version).toBe(1);
  });
});

describe("PUT /v1/incidents/:id/confirmed-cause", () => {
  async function addIncident(): Promise<string> {
    const { rows } = await pool.query("INSERT INTO alert_rules (service_id, type, config) VALUES ($1, 'consecutive_failures', '{\"count\": 3}') RETURNING id", [shop]);
    return (await pool.query("INSERT INTO incidents (service_id, rule_id, summary) VALUES ($1, $2, 'x') RETURNING id", [shop, rows[0].id])).rows[0].id;
  }
  const put = (id: string, body: object, user = admin) => request(app).put(`/v1/incidents/${id}/confirmed-cause`).set(user.headers).send(body);

  it("stores the cause without an investigation, and the last answer counts", async () => {
    const id = await addIncident();
    expect((await put(id, { category: "database", cause: "Pool too small" }).expect(200)).body).toMatchObject({ id, confirmed_category: "database", confirmed_cause: "Pool too small", confirmed_at: expect.any(String) });
    expect((await put(id, { category: "bad_deploy", cause: "Release 7" }).expect(200)).body).toMatchObject({ confirmed_category: "bad_deploy" });
    expect(await audited()).toEqual([
      { actor_id: admin.id, action: "incident.cause_confirmed", target_id: id, detail: { category: "database" } },
      { actor_id: admin.id, action: "incident.cause_confirmed", target_id: id, detail: { category: "bad_deploy" } },
    ]);
  });

  it("refuses viewers, bad input and unknown incidents", async () => {
    const id = await addIncident();
    expect((await put(id, { category: "database", cause: "x" }, viewer)).status).toBe(403);
    for (const body of [{}, { category: "traffic_spike", cause: "x" }, { category: "database" }, { category: "database", cause: " " }, { category: "database", cause: "x".repeat(1001) }]) {
      expect((await put(id, body)).status).toBe(400);
    }
    expect([(await put("x", { category: "database", cause: "x" })).status, (await put(randomUUID(), { category: "database", cause: "x" })).status]).toEqual([400, 404]);
  });
});

it("PATCH /v1/services/:id turns AI on and off, and it starts off", async () => {
  const get = async () => (await request(app).get(`/v1/services/${shop}`).set(viewer.headers)).body.ai_enabled;
  const patch = (body: object) => request(app).patch(`/v1/services/${shop}`).set(admin.headers).send(body);
  expect(await get()).toBe(false);
  expect((await patch({ aiEnabled: true }).expect(200)).body.ai_enabled).toBe(true);
  await patch({ name: "Renamed" }).expect(200);
  expect(await get()).toBe(true);
  await patch({ aiEnabled: false }).expect(200);
  expect(await get()).toBe(false);
  expect((await patch({ aiEnabled: "yes" })).status).toBe(400);
});
