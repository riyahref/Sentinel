import request from "supertest";
import app from "../app";

describe("Services CRUD Integration Tests", () => {
  let authToken: string;

  beforeEach(async () => {
    const loginRes = await request(app)
      .post("/v1/auth/login")
      .send({ email: "admin@sentinel.local", password: "sentinelpass123" });

    authToken = loginRes.body.accessToken;
  });

  describe("POST /v1/services", () => {
    it("should successfully create a new service and return an API key", async () => {
      const payload = {
        name: "Test Auth API Service",
        url: "http://localhost:5000/health",
        checkIntervalSeconds: 5,
        expectedStatusCode: 200,
        timeoutMs: 2000,
      };

      const response = await request(app)
        .post("/v1/services")
        .set("Authorization", `Bearer ${authToken}`)
        .send(payload);

      expect(response.status).toBe(201);
      expect(response.body).toHaveProperty("id");
      expect(response.body.name).toBe(payload.name);
      expect(response.body.url).toBe(payload.url);
      expect(response.body).toHaveProperty("apiKey");
      expect(response.body.apiKey).toMatch(/^sen_/);
    });

    it("should reject service creation without auth token", async () => {
      const response = await request(app)
        .post("/v1/services")
        .send({
          name: "Unauthorized Service",
          url: "http://localhost:5000/health",
          checkIntervalSeconds: 5,
          expectedStatusCode: 200,
          timeoutMs: 2000,
        });

      expect(response.status).toBe(401);
    });

    it("should reject service creation with invalid URL or interval", async () => {
      const response = await request(app)
        .post("/v1/services")
        .set("Authorization", `Bearer ${authToken}`)
        .send({
          name: "Invalid Service",
          url: "not-a-valid-url",
          checkIntervalSeconds: 0,
        });

      expect(response.status).toBe(400);
    });
  });

  describe("GET /v1/services", () => {
    it("should list registered services when authenticated", async () => {
      await request(app)
        .post("/v1/services")
        .set("Authorization", `Bearer ${authToken}`)
        .send({
          name: "Service 1",
          url: "http://localhost:5001/health",
          checkIntervalSeconds: 10,
          expectedStatusCode: 200,
          timeoutMs: 3000,
        });

      const response = await request(app)
        .get("/v1/services")
        .set("Authorization", `Bearer ${authToken}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body)).toBe(true);
      expect(response.body.length).toBe(1);
      expect(response.body[0].name).toBe("Service 1");
    });

    it("should reject listing services without auth token", async () => {
      const response = await request(app).get("/v1/services");
      expect(response.status).toBe(401);
    });
  });

  describe("GET /v1/services/:id", () => {
    it("should return detailed metrics for an existing service", async () => {
      const createRes = await request(app)
        .post("/v1/services")
        .set("Authorization", `Bearer ${authToken}`)
        .send({
          name: "Detailed Service",
          url: "http://localhost:5002/health",
          checkIntervalSeconds: 5,
          expectedStatusCode: 200,
          timeoutMs: 1000,
        });

      const serviceId = createRes.body.id;

      const detailRes = await request(app)
        .get(`/v1/services/${serviceId}`)
        .set("Authorization", `Bearer ${authToken}`);

      expect(detailRes.status).toBe(200);
      expect(detailRes.body.id).toBe(serviceId);
      expect(detailRes.body.name).toBe("Detailed Service");
      expect(detailRes.body).toHaveProperty("status");
      expect(detailRes.body).toHaveProperty("uptime");
      expect(detailRes.body).toHaveProperty("latency");
    });

    it("should return 404 for non-existent service ID", async () => {
      const fakeId = "00000000-0000-0000-0000-000000000000";
      const response = await request(app)
        .get(`/v1/services/${fakeId}`)
        .set("Authorization", `Bearer ${authToken}`);

      expect(response.status).toBe(404);
    });
  });
});
