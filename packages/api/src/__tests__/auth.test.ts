import request from "supertest";
import app from "../app";
import { pool } from "../config/db";
import { operator } from "./credentials";

describe("Auth Endpoints Integration Tests", () => {
  const defaultCredentials = operator;

  it("creates the first account as an admin", async () => {
    const { rows } = await pool.query("SELECT email, role FROM users");
    expect(rows).toEqual([{ email: operator.email, role: "admin" }]);
  });

  describe("POST /v1/auth/login", () => {
    it("should successfully log in with valid operator credentials", async () => {
      const response = await request(app)
        .post("/v1/auth/login")
        .send(defaultCredentials);

      expect(response.status).toBe(200);
      expect(response.body).toHaveProperty("user");
      expect(response.body.user.email).toBe(defaultCredentials.email);
      expect(response.body).toHaveProperty("accessToken");
    });

    it("should fail login with invalid password", async () => {
      const response = await request(app)
        .post("/v1/auth/login")
        .send({ email: defaultCredentials.email, password: "wrongpassword" });

      expect(response.status).toBe(401);
      expect(response.body.error).toHaveProperty("message");
    });

    it("should fail login with invalid request body schema", async () => {
      const response = await request(app)
        .post("/v1/auth/login")
        .send({ email: "invalid-email" });

      expect(response.status).toBe(400);
    });
  });

  describe("GET /v1/auth/me", () => {
    it("should return user details when provided valid Bearer token", async () => {
      const loginRes = await request(app)
        .post("/v1/auth/login")
        .send(defaultCredentials);

      const { accessToken } = loginRes.body;

      const meRes = await request(app)
        .get("/v1/auth/me")
        .set("Authorization", `Bearer ${accessToken}`);

      expect(meRes.status).toBe(200);
      expect(meRes.body.user.email).toBe(defaultCredentials.email);
    });

    it("should reject request without Bearer token", async () => {
      const response = await request(app).get("/v1/auth/me");
      expect(response.status).toBe(401);
    });
  });
});
