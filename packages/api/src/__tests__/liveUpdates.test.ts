import { randomUUID } from "crypto";
import http from "http";
import { AddressInfo } from "net";
import jwt from "jsonwebtoken";
import request from "supertest";
import { Socket, io } from "socket.io-client";
import app from "../app";
import { env } from "../config/env";
import { pool } from "../config/db";
import { redis } from "../config/redis";
import { LiveUpdates, startLiveUpdates } from "../liveUpdates";
import { signInAs } from "./credentials";

const CHANNEL = "service:status_changed";
const server = http.createServer(app);
let live: LiveUpdates;
let base: string;
let sockets: Socket[];

beforeAll(async () => {
  live = await startLiveUpdates(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
beforeEach(() => {
  sockets = [];
});
afterEach(() => sockets.forEach((socket) => socket.disconnect()));
afterAll(() => live.close());

function open(auth: object | undefined, { origin, transport = "websocket" }: { origin?: string; transport?: string } = {}) {
  const socket = io(base, {
    auth,
    transports: [transport],
    forceNew: true,
    reconnection: false,
    extraHeaders: origin ? { Origin: origin } : undefined,
  });
  const received: unknown[] = [];
  socket.on(CHANNEL, (update) => received.push(update));
  sockets.push(socket);
  const result = new Promise<string>((resolve) => {
    socket.on("connect", () => resolve("connected"));
    socket.on("connect_error", (error) => resolve(`refused: ${error.message}`));
  });
  return { socket, received, result };
}

/**
 * Waits for one update and returns those with its service ID. Redis channels ignore the database number,
 * so suites running at the same time are heard here too.
 */
async function updatesFor(serviceId: string, { socket, received }: { socket: Socket; received: any[] }) {
  while (!received.some((update) => update.serviceId === serviceId)) {
    await new Promise((resolve) => socket.once(CHANNEL, resolve));
  }
  return received.filter((update) => update.serviceId === serviceId);
}

const tokenOf = (user: { headers: { Authorization: string } }) => user.headers.Authorization.replace("Bearer ", "");
const signToken = (claims: object, options: jwt.SignOptions, secret = env.JWT_SECRET) =>
  jwt.sign({ role: "viewer", type: "access", ...claims }, secret, options);

it.each(["websocket", "polling"])("E8: a signed-in user gets updates over %s, others are refused and get none", async (transport) => {
  const user = await signInAs("viewer");
  const good = open({ token: tokenOf(user) }, { transport });
  const claims = { userId: user.id, email: user.email };
  const refused = {
    "no token": open(undefined, { transport }),
    "not a string": open({ token: { $ne: null } }, { transport }),
    garbage: open({ token: "garbage" }, { transport }),
    "another secret": open({ token: signToken(claims, { expiresIn: "5m" }, "another secret of sufficient length") }, { transport }),
    expired: open({ token: signToken(claims, { expiresIn: "-1s" }) }, { transport }),
    "another type": open({ token: signToken({ ...claims, type: "refresh" }, { expiresIn: "5m" }) }, { transport }),
  };
  expect(await good.result).toBe("connected");
  for (const [name, { result }] of Object.entries(refused)) {
    expect([name, await result]).toEqual([name, "refused: UNAUTHORIZED"]);
  }

  const update = { serviceId: randomUUID(), success: true };
  await redis.publish(CHANNEL, JSON.stringify(update));
  expect(await updatesFor(update.serviceId, good)).toEqual([update]);
  expect(Object.values(refused).flatMap(({ received }) => received)).toEqual([]);
});

it("passes on incident changes", async () => {
  const { socket, result } = open({ token: tokenOf(await signInAs("viewer")) });
  await result;
  const change = { incidentId: randomUUID(), serviceId: randomUUID(), status: "open" };
  const received = new Promise((resolve) => {
    socket.on("incident:changed", (update) => update.incidentId === change.incidentId && resolve(update));
  });
  await redis.publish("incident:changed", JSON.stringify(change));
  expect(await received).toEqual(change);
});

it("refuses a disabled account, whose token is still valid", async () => {
  const user = await signInAs("viewer");
  await pool.query("UPDATE users SET disabled_at = now() WHERE id = $1", [user.id]);
  expect(await open({ token: tokenOf(user) }).result).toBe("refused: UNAUTHORIZED");
});

it("disconnects when the token expires", async () => {
  const user = await signInAs("viewer");
  const token = signToken({ userId: user.id, email: user.email }, { expiresIn: "2s" });
  const { socket, result } = open({ token });
  expect(await result).toBe("connected");
  const reason = await new Promise((resolve) => socket.on("disconnect", resolve));
  expect(reason).toBe("io server disconnect");
  expect(Date.now()).toBeGreaterThanOrEqual((jwt.decode(token) as jwt.JwtPayload).exp! * 1000 - 50);
});

it("refuses other sites, also with a valid token", async () => {
  const token = tokenOf(await signInAs("viewer"));
  for (const transport of ["websocket", "polling"]) {
    expect(await open({ token }, { origin: "https://evil.example", transport }).result).toMatch(/^refused/);
    expect(await open({ token }, { origin: "http://localhost:3001", transport }).result).toBe("connected");
  }
});

it("survives a message that isn't JSON", async () => {
  const client = open({ token: tokenOf(await signInAs("viewer")) });
  await client.result;
  await redis.publish(CHANNEL, "{not json");
  const update = { serviceId: randomUUID() };
  await redis.publish(CHANNEL, JSON.stringify(update));
  expect(await updatesFor(update.serviceId, client)).toEqual([update]);
});

describe("CORS for the REST API", () => {
  const preflight = (origin: string) =>
    request(app).options("/v1/services").set("Origin", origin).set("Access-Control-Request-Method", "POST");

  it("allows the dashboard's origin with credentials", async () => {
    const { headers } = await preflight("http://localhost:3001");
    expect(headers["access-control-allow-origin"]).toBe("http://localhost:3001");
    expect(headers["access-control-allow-credentials"]).toBe("true");
  });

  it.each(["https://evil.example", "http://localhost:3001.evil.example", "null"])("gives %s no permission", async (origin) => {
    for (const response of [await preflight(origin), await request(app).get("/healthz").set("Origin", origin)]) {
      expect(response.headers["access-control-allow-origin"]).toBeUndefined();
    }
  });
});
