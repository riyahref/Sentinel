import request from "supertest";
import app from "../app";
import { pool } from "../config/db";
import { logger } from "../config/logger";
import { hashApiKey } from "../utils/crypto";
import { operator, signInAs } from "./credentials";

const signIn = (email: string, password: string, address = "203.0.113.1") =>
  request(app).post("/v1/auth/login").set("X-Forwarded-For", address).send({ email, password });

/** Sends requests until one is refused and returns how many were let through. */
async function countAllowed(send: () => request.Test, most: number): Promise<{ allowed: number; refused?: request.Response }> {
  for (let allowed = 0; allowed < most; ) {
    const batch = await Promise.all(Array.from({ length: Math.min(20, most - allowed) }, () => send()));
    const refused = batch.find((response) => response.status === 429);
    allowed += batch.filter((response) => response.status !== 429).length;
    if (refused) return { allowed, refused };
  }
  return { allowed: most };
}

function expectRefusal(response: request.Response | undefined) {
  expect(response?.status).toBe(429);
  expect(response?.body.error).toMatchObject({ code: "RATE_LIMITED", requestId: expect.any(String) });
  expect(Number(response?.headers["retry-after"])).toBeGreaterThanOrEqual(1);
}

afterEach(() => {
  app.set("trust proxy", 0);
  jest.restoreAllMocks();
});

describe("Login", () => {
  it("allows 5 attempts a minute for an account from one address, then refuses the right password too", async () => {
    for (let n = 0; n < 5; n++) expect((await signIn(operator.email, "wrong")).status).toBe(401);
    expectRefusal(await signIn(operator.email.toUpperCase(), operator.password));
  });

  it("allows 20 attempts a minute from one address, over all accounts", async () => {
    // At once, because the bucket refills one attempt every 3 seconds.
    const replies = await Promise.all(Array.from({ length: 21 }, (_, n) => signIn(`user-${n}@sentinel.test`, "wrong")));
    expect(replies.map((reply) => reply.status).sort()).toEqual([...Array(20).fill(401), 429]);
  });

  it("ignores X-Forwarded-For unless a proxy is configured", async () => {
    const statuses = [];
    for (let n = 0; n < 6; n++) statuses.push((await signIn(operator.email, "wrong", `198.51.100.${n}`)).status);
    expect(statuses.at(-1)).toBe(429);
  });

  it("behind one proxy, counts the address the proxy added and not the ones a client made up", async () => {
    app.set("trust proxy", 1);
    const statuses = [];
    for (let n = 0; n < 6; n++) statuses.push((await signIn(operator.email, "wrong", `198.51.100.${n}, 203.0.113.9`)).status);
    expect(statuses.at(-1)).toBe(429);
    expect((await signIn(operator.email, operator.password, "203.0.113.10")).status).toBe(200);
  });

  it("counts an IPv6 network of 64 bits as one address, because one client owns all of it", async () => {
    app.set("trust proxy", 1);
    const statuses = [];
    for (let n = 1; n <= 6; n++) statuses.push((await signIn(operator.email, "wrong", `2001:db8:1:2::${n}`)).status);
    expect(statuses.at(-1)).toBe(429);
    expect((await signIn(operator.email, "wrong", "2001:db8:1:3::1")).status).toBe(401);
  });

  it("many addresses failing on one account add delay and an alert, and never lock the account", async () => {
    app.set("trust proxy", 1);
    const alert = jest.spyOn(logger, "error").mockImplementation(() => undefined);
    let slowest = 0;
    for (let n = 1; n <= 14; n++) {
      const startedAt = Date.now();
      expect((await signIn(operator.email, "wrong", `198.51.100.${n}`)).status).toBe(401);
      slowest = Math.max(slowest, Date.now() - startedAt);
    }
    expect(slowest).toBeGreaterThanOrEqual(1000);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0]).toEqual([{ event: "login_attack", email: operator.email }, expect.any(String)]);

    const startedAt = Date.now();
    expect((await signIn(operator.email, operator.password, "192.0.2.1")).status).toBe(200);
    expect(Date.now() - startedAt).toBeLessThan(1000);
  }, 30_000);
});

it("refresh allows 30 a minute from one address", async () => {
  const { allowed, refused } = await countAllowed(() => request(app).post("/v1/auth/refresh").set("Origin", "http://localhost:3001"), 40);
  expect(allowed).toBe(30);
  expectRefusal(refused);
});

describe("Signed-in users", () => {
  it("get 300 reads and 60 writes a minute, counted apart and per user", async () => {
    const [first, second] = [await signInAs("admin"), await signInAs("viewer")];
    const write = () => request(app).post("/v1/services").set(first.headers).send({});
    const read = (user = first) => request(app).get("/v1/auth/me").set(user.headers);

    const writes = await countAllowed(write, 80);
    // The bucket refills by one a second while this runs.
    expect(writes.allowed).toBeGreaterThanOrEqual(60);
    expect(writes.allowed).toBeLessThanOrEqual(65);
    expectRefusal(writes.refused);

    const reads = await countAllowed(read, 400);
    expect(reads.allowed).toBeGreaterThanOrEqual(300);
    expect(reads.allowed).toBeLessThanOrEqual(340);
    expectRefusal(reads.refused);
    expect((await read(second)).status).toBe(200);
  }, 30_000);

  it("can't use a stolen access token to guess the current password", async () => {
    const { headers } = await signInAs("viewer");
    const guess = () =>
      request(app).post("/v1/auth/password").set(headers).send({ currentPassword: "guess", newPassword: "a-new-long-password" });
    for (let n = 0; n < 5; n++) expect((await guess()).status).toBe(400);
    expectRefusal(await guess());
  });
});

it("error ingest allows a burst of 100 per key", async () => {
  for (const name of ["a", "b"]) {
    await pool.query(
      `WITH s AS (INSERT INTO services (name, url) VALUES ($1, 'http://not-registered.invalid') RETURNING id)
       INSERT INTO service_api_keys (service_id, name, key_hash, scopes) SELECT id, 'default', $2, '{errors:write}' FROM s`,
      [name, hashApiKey(`sen_${name}`)]
    );
  }
  const report = (key: string) => request(app).post("/v1/errors").set("X-Sentinel-Key", key).send({ message: "failed" });
  const { allowed, refused } = await countAllowed(() => report("sen_a"), 160);
  expect(allowed).toBeGreaterThanOrEqual(100);
  expect(allowed).toBeLessThan(160);
  expectRefusal(refused);
  expect((await report("sen_b")).status).toBe(201);
}, 30_000);
