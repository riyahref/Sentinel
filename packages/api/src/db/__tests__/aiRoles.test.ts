import { Pool } from "pg";
import { AI_READ_ROLE, AI_WRITE_ROLE, aiDatabasePassword, aiDatabaseUrl, enqueueJob } from "@sentinel/platform";
import { setUpAiRoles } from "../aiRoles";
import { runMigrations } from "../migrate";
import { createTestDatabase } from "./testDatabase";

let owner: Pool;
let drop: () => Promise<void>;
let read: Pool;
let write: Pool;
let serviceId: string;
let incidentId: string;

beforeAll(async () => {
  ({ pool: owner, drop } = await createTestDatabase());
  await runMigrations(owner);
  // Twice at once and once more: two starts may overlap, and every start repeats it.
  await Promise.all([setUpAiRoles(owner, aiDatabasePassword()), setUpAiRoles(owner, aiDatabasePassword())]);
  await setUpAiRoles(owner, aiDatabasePassword());
  const { rows } = await owner.query("SELECT current_database() AS name");
  const url = new URL(process.env.DATABASE_URL as string);
  url.pathname = `/${rows[0].name}`;
  const connect = (role: string) => new Pool({ connectionString: aiDatabaseUrl(url.toString(), role, aiDatabasePassword()), max: 2 });
  read = connect(AI_READ_ROLE);
  write = connect(AI_WRITE_ROLE);
  serviceId = (await owner.query("INSERT INTO services (name, url) VALUES ('Shop', 'https://user:pass@shop.invalid') RETURNING id")).rows[0].id;
  const rule = (await owner.query("INSERT INTO alert_rules (service_id, type) VALUES ($1, 'consecutive_failures') RETURNING id", [serviceId])).rows[0].id;
  incidentId = (await owner.query("INSERT INTO incidents (service_id, rule_id, summary) VALUES ($1, $2, 'x') RETURNING id", [serviceId, rule])).rows[0].id;
});

afterAll(async () => {
  await Promise.all([read?.end(), write?.end()]);
  await drop();
});

const DENIED = { code: "42501" };

describe.each(["read", "write"] as const)("the %s role", (name) => {
  const pool = () => (name === "read" ? read : write);

  it.each(["users", "sessions", "service_api_keys", "audit_log", "alert_rules", "notification_deliveries", "schema_migrations"])("can't read %s", async (table) => {
    // The table is there, so the refusal isn't about its name.
    await owner.query(`SELECT 1 FROM ${table} LIMIT 1`);
    await expect(pool().query(`SELECT 1 FROM ${table} LIMIT 1`)).rejects.toMatchObject(DENIED);
  });

  it.each(["url", "api_key_hash"])("can't read services.%s", async (column) => {
    await expect(pool().query(`SELECT ${column} FROM services`)).rejects.toMatchObject(DENIED);
    await expect(pool().query("SELECT * FROM services")).rejects.toMatchObject(DENIED);
    expect((await pool().query("SELECT id, name FROM services")).rows).toHaveLength(1);
  });

  it("can't change what others own", async () => {
    for (const sql of ["UPDATE services SET name = 'x'", "DELETE FROM incidents", "UPDATE incidents SET resolved_at = now()", "TRUNCATE checks", "INSERT INTO deploys (service_id, version, deployed_at) VALUES (gen_random_uuid(), '1', now())", "CREATE TABLE mine (id int)"]) {
      await expect(pool().query(sql)).rejects.toMatchObject({ code: expect.stringMatching(/^(42501|25006)$/) });
    }
  });

  it("has no way to more rights", async () => {
    const { rows } = await owner.query("SELECT rolsuper, rolcreaterole, rolcreatedb, rolbypassrls, rolreplication FROM pg_roles WHERE rolname = $1", [name === "read" ? AI_READ_ROLE : AI_WRITE_ROLE]);
    expect(Object.values(rows[0])).toEqual([false, false, false, false, false]);
    await expect(pool().query("SET ROLE postgres")).rejects.toMatchObject(DENIED);
  });
});

it("the read role can't write, even its own investigations", async () => {
  await expect(read.query("INSERT INTO investigations (incident_id, trigger) VALUES ($1, 'auto')", [incidentId])).rejects.toMatchObject({ code: expect.stringMatching(/^(42501|25006)$/) });
  await expect(read.query("SELECT * FROM jobs")).rejects.toMatchObject(DENIED);
});

it("the write role can't record feedback or a confirmed cause", async () => {
  await expect(write.query("UPDATE investigations SET feedback = 'correct'")).rejects.toMatchObject(DENIED);
  await expect(write.query("UPDATE incidents SET confirmed_cause = 'x'")).rejects.toMatchObject(DENIED);
});

it("the write role sees its own two queues, and can add one kind of notification", async () => {
  await enqueueJob(owner, { queue: "notifications", payload: { event: "opened" }, dedupeKey: "secret" });
  await enqueueJob(owner, { queue: "investigations", payload: {}, dedupeKey: "mine" });
  expect((await write.query("SELECT queue FROM jobs")).rows).toEqual([{ queue: "investigations" }]);
  expect((await write.query("UPDATE jobs SET status = 'done'")).rowCount).toBe(1);
  expect(await enqueueJob(write, { queue: "model-runs", payload: {}, dedupeKey: "run" })).toBe(true);
  const finding = { queue: "notifications", payload: { event: "investigated" }, dedupeKey: "finding" };
  expect([await enqueueJob(write, finding), await enqueueJob(write, finding)]).toEqual([true, false]);
  await expect(enqueueJob(write, { queue: "notifications", payload: { event: "test" }, dedupeKey: "t" })).rejects.toMatchObject(DENIED);
  await expect(enqueueJob(write, { queue: "other", payload: {} })).rejects.toMatchObject(DENIED);
});

it("needs a password in production", () => {
  expect(() => aiDatabasePassword({ NODE_ENV: "production" })).toThrow("AI_DATABASE_PASSWORD is not set");
  expect(aiDatabasePassword({ NODE_ENV: "production", AI_DATABASE_PASSWORD: "x" })).toBe("x");
  expect(aiDatabaseUrl("postgres://postgres:old@db:5432/sentinel", "role", "a/b@c")).toBe("postgres://role:a%2Fb%40c@db:5432/sentinel");
});
