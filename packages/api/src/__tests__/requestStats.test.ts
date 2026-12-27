import { randomUUID } from "crypto";
import request from "supertest";
import app from "../app";
import { pool } from "../config/db";
import { redis } from "../config/redis";
import { flushRequestStats } from "../services/requestStats";
import { signInAs } from "./credentials";

const { apiStatsKey } = require("@sentinel/platform") as typeof import("@sentinel/platform");
const { register } = require("prom-client") as { register: { metrics(): Promise<string> } };

const stored = async () => {
  const now = Math.floor(Date.now() / 60_000);
  const all = await Promise.all([now, now - 1].map((minute) => redis.hgetall(apiStatsKey(minute))));
  const sum = (name: string) => all.reduce((total, counts) => total + Number(counts[name] ?? 0), 0);
  return { requests: sum("requests"), errors: sum("errors") };
};

it("counts requests and server errors for the worker's self-alert", async () => {
  const { headers } = await signInAs("viewer");
  await flushRequestStats();
  await redis.flushdb();
  await request(app).get("/healthz");
  await request(app).get("/v1/services");
  const failing = jest.spyOn(pool, "query").mockRejectedValue(new Error("broken") as never);
  expect((await request(app).get("/v1/services").set(headers)).status).toBe(500);
  failing.mockRestore();
  await flushRequestStats();
  expect(await stored()).toEqual({ requests: 3, errors: 1 });
});

it("names routes by their pattern, so IDs don't become series", async () => {
  const id = randomUUID();
  const { headers } = await signInAs("viewer");
  await request(app).get(`/v1/services/${id}/checks`).set(headers);
  await request(app).get(`/v1/services/${id}`).set(headers);
  await request(app).get(`/${id}`);
  const text = await register.metrics();
  expect(text).toContain('route="/v1/services/:id/checks"');
  expect(text).toContain('route="/v1/services/:id"');
  expect(text).toContain('route="none"');
  expect(text).not.toContain(id);
});
