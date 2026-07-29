import request from "supertest";
import app from "../app";

describe("Error Ingestion Endpoints Integration Tests", () => {
  let apiKey: string;
  let authToken: string;

  beforeEach(async () => {
    const loginRes = await request(app)
      .post("/v1/auth/login")
      .send({ email: "admin@sentinel.local", password: "sentinelpass123" });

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
