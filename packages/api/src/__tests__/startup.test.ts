import { spawnSync } from "child_process";
import crypto from "crypto";
import path from "path";
import jwt from "jsonwebtoken";
import request from "supertest";
import app from "../app";
import { describeUnsafeSecret } from "../config/secrets";
import { operator } from "./credentials";

const GOOD = crypto.randomBytes(32).toString("hex");

/** Loads the configuration in a process of its own, the way the server does. */
function loadConfig(change: Record<string, string | undefined>) {
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: "production", JWT_SECRET: GOOD, JWT_REFRESH_SECRET: "", ALLOWED_ORIGINS: "https://sentinel.test", ...change };
  const result = spawnSync(
    process.execPath,
    ["-r", "ts-node/register/transpile-only", "-e", "const { env } = require('./src/config/env'); console.log('SECRET=' + env.JWT_SECRET)"],
    { cwd: path.resolve(__dirname, "../.."), env, encoding: "utf8" }
  );
  return { status: result.status, output: result.stdout + result.stderr, secret: /^SECRET=(.*)$/m.exec(result.stdout)?.[1] };
}

describe("describeUnsafeSecret", () => {
  it.each([
    ["missing", undefined, "is missing"],
    ["empty", "", "is missing"],
    ["short", "x7".repeat(15), "is shorter than 32 characters"],
    ["a placeholder", "CHANGE_THIS_TO_A_LONG_RANDOM_VALUE_0123456789", "is still a placeholder"],
    ["a lower-case placeholder", "please-change-this-value-before-you-deploy-it", "is still a placeholder"],
  ])("rejects a %s secret", (_name, value, problem) => {
    expect(describeUnsafeSecret(value)).toBe(problem);
  });

  it("rejects a published secret, known by its fingerprint only", () => {
    const published = "a value that once stood in a public file 1234";
    const fingerprint = crypto.createHash("sha256").update(published).digest("hex");
    expect(describeUnsafeSecret(published)).toBeNull();
    expect(describeUnsafeSecret(published, new Set([fingerprint]))).toBe("has been published and is known to everyone");
  });

  it("accepts a random one", () => {
    expect(describeUnsafeSecret(GOOD)).toBeNull();
  });
});

describe("Configuration (E1)", () => {
  it("production starts with a good secret and refuses every bad one, without printing it", () => {
    expect(loadConfig({})).toMatchObject({ status: 0, secret: GOOD });
    const bad = "short-secret-value";
    for (const value of ["", bad, "CHANGE_THIS_TO_A_LONG_RANDOM_VALUE_0123456789"]) {
      const { status, output } = loadConfig({ JWT_SECRET: value });
      expect(status).toBe(1);
      expect(output).toContain("JWT_SECRET");
      expect(output).not.toContain(bad);
    }
  }, 60_000);

  it("production needs the dashboard's origin", () => {
    const { status, output } = loadConfig({ ALLOWED_ORIGINS: "" });
    expect(status).toBe(1);
    expect(output).toContain("ALLOWED_ORIGINS");
  }, 60_000);

  it("development uses an unsafe secret with a warning that doesn't show it", () => {
    const { status, secret, output } = loadConfig({ NODE_ENV: "development", JWT_SECRET: "short-secret-value" });
    expect({ status, secret }).toEqual({ status: 0, secret: "short-secret-value" });
    expect(output).toContain("JWT_SECRET is shorter than 32 characters");
    expect(output.split("short-secret-value")).toHaveLength(2); // Only this test's own console.log.
  }, 60_000);

  it("development generates a missing secret, a new one per start", () => {
    // Empty, because dotenv would fill an unset variable from a developer's .env.
    const runs = [1, 2].map(() => loadConfig({ NODE_ENV: "development", JWT_SECRET: "" }));
    for (const { status, secret, output } of runs) {
      expect(status).toBe(0);
      expect(secret).toMatch(/^[0-9a-f]{64}$/);
      expect(output.split(secret!)).toHaveLength(2);
    }
    expect(runs[0].secret).not.toBe(runs[1].secret);
  }, 60_000);

  it("a token signed with another secret gets 401", async () => {
    const { body } = await request(app).post("/v1/auth/login").send(operator);
    const claims = jwt.decode(body.accessToken) as jwt.JwtPayload;
    delete claims.exp;
    for (const forged of [
      jwt.sign(claims, "a published development secret, 40 chars.", { expiresIn: "15m" }),
      jwt.sign(claims, "", { algorithm: "none", expiresIn: "15m" }),
    ]) {
      const response = await request(app).get("/v1/services").set("Authorization", `Bearer ${forged}`);
      expect(response.status).toBe(401);
    }
  });
});
