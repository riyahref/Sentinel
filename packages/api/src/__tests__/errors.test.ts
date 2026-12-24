import request from "supertest";
import app from "../app";
import { pool } from "../config/db";
import { operator } from "./credentials";

describe("Error Ingestion Endpoints Integration Tests", () => {
  let apiKey: string;
  let authToken: string;

  beforeEach(async () => {
    const loginRes = await request(app)
      .post("/v1/auth/login")
      .send(operator);

    authToken = loginRes.body.accessToken;

    const createServiceRes = await request(app)
      .post("/v1/services")
      .set("Authorization", `Bearer ${authToken}`)
      .send({
        name: "SDK Test Service",
        url: "http://localhost:6000/health",
        checkIntervalSeconds: 5,
        expectedStatusCode: 200,
        timeoutMs: 1000,
      });

    apiKey = createServiceRes.body.apiKey;
  });

  describe("POST /v1/errors", () => {
    it("should successfully ingest error event when valid X-Sentinel-Key header is provided", async () => {
      const errorPayload = {
        message: "Unhandled NullPointer exception in payment service",
        stackTrace: "Error: Unhandled NullPointer\n    at PaymentHandler.process (/app/src/payment.ts:42)",
        route: "/api/checkout",
      };

      const response = await request(app)
        .post("/v1/errors")
        .set("X-Sentinel-Key", apiKey)
        .send(errorPayload);

      expect(response.status).toBe(201);
      expect(response.body).toHaveProperty("id");
      expect(response.body.message).toBe(errorPayload.message);
    });

    it.each([
      ["a year ahead", 365 * 24 * 60 * 60, true],
      ["6 minutes ahead", 6 * 60, true],
      ["4 minutes ahead, as a clock may be", 4 * 60, false],
      ["an hour ago", -60 * 60, false],
    ])("stores the server's time for an occurredAt too far in the future: %s", async (_name, seconds, replaced) => {
      const occurredAt = new Date(Date.now() + seconds * 1000).toISOString();
      const response = await request(app).post("/v1/errors").set("X-Sentinel-Key", apiKey).send({ message: "x", occurredAt });
      expect(response.status).toBe(201);
      const { rows } = await pool.query("SELECT occurred_at, abs(extract(epoch FROM now() - occurred_at)) < 30 AS is_now FROM error_events");
      expect(rows[0].is_now).toBe(replaced);
      if (!replaced) expect(rows[0].occurred_at.toISOString()).toBe(occurredAt);
      expect(response.body.occurred_at).toBe(rows[0].occurred_at.toISOString());
    });

    it("should reject error ingestion when invalid or missing X-Sentinel-Key is provided", async () => {
      const errorPayload = {
        message: "Test Error",
        stackTrace: "Error: Test",
      };

      const missingKeyRes = await request(app)
        .post("/v1/errors")
        .send(errorPayload);

      expect(missingKeyRes.status).toBe(401);

      const invalidKeyRes = await request(app)
        .post("/v1/errors")
        .set("X-Sentinel-Key", "sen_invalid123456789")
        .send(errorPayload);

      expect(invalidKeyRes.status).toBe(401);
    });

    it("should reject error ingestion when required body fields are missing", async () => {
      const invalidPayload = {
        route: "/api/checkout",
      };

      const response = await request(app)
        .post("/v1/errors")
        .set("X-Sentinel-Key", apiKey)
        .send(invalidPayload);

      expect(response.status).toBe(400);
    });
  });
});
