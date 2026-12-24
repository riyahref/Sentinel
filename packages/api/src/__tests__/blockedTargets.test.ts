import request from "supertest";
import app from "../app";
import { pool } from "../config/db";
import { operator } from "./credentials";

let token: string;
beforeEach(async () => {
  token = (await request(app).post("/v1/auth/login").send(operator)).body.accessToken;
});

const create = (url: string) =>
  request(app).post("/v1/services").set("Authorization", `Bearer ${token}`).send({ name: "Target", url });

const hostAndPort = (value: string | undefined) => new URL(value as string).host;

it.each([
  ["cloud metadata (E4)", "http://169.254.169.254/latest/meta-data/"],
  ["metadata in decimal form", "http://2852039166/"],
  ["metadata in octal form", "http://0251.0376.0251.0376/"],
  ["metadata as mapped IPv6", "http://[::ffff:169.254.169.254]/"],
  ["the IPv6 metadata address", "http://[fd00:ec2::254]/"],
  ["the unspecified address", "http://0.0.0.0/"],
  ["another protocol", "ftp://example.com/"],
  ["credentials", "http://user:pass@localhost:5000/"],
  ["Sentinel's own Postgres", `http://${hostAndPort(process.env.DATABASE_URL)}/`],
  ["Sentinel's own Postgres by name", `http://${hostAndPort(process.env.DATABASE_URL).replace("127.0.0.1", "localhost")}/`],
  ["Sentinel's own Redis", `http://${hostAndPort(process.env.REDIS_URL)}/`],
])("refuses %s and stores nothing", async (_name, url) => {
  const response = await create(url);
  expect(response.body.error).toMatchObject({ code: "TARGET_NOT_ALLOWED", requestId: expect.any(String) });
  expect(response.status).toBe(400);
  expect((await pool.query("SELECT 1 FROM services")).rowCount).toBe(0);
});

it("accepts a name that doesn't resolve, because the service may be down", async () => {
  expect((await create("http://not-registered.invalid/health")).status).toBe(201);
});

it("accepts another port on this machine while private targets are open", async () => {
  expect((await create("http://localhost:3000/healthz")).status).toBe(201);
});
