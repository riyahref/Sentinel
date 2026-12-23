import request from "supertest";
import app from "../app";
import { pool } from "../config/db";
import { operator } from "./credentials";

async function signIn(): Promise<string> {
  const response = await request(app).post("/v1/auth/login").send(operator);
  return response.body.accessToken;
}

async function insertService(): Promise<string> {
  const { rows } = await pool.query(
    `INSERT INTO services (name, url, created_at)
     VALUES ('Uptime target', 'http://localhost:5000/health', now() - interval '2 days')
     RETURNING id`
  );
  return rows[0].id;
}

/** One check every 30s ending now. Only the newest `successful` checks succeed. */
async function insertChecks(serviceId: string, total: number, successful: number): Promise<void> {
  await pool.query(
    `INSERT INTO checks (service_id, checked_at, status_code, latency_ms, success)
     SELECT $1, now() - n * interval '30 seconds', CASE WHEN n < $3 THEN 200 ELSE 500 END, 100, n < $3
     FROM generate_series(0, $2::int - 1) AS n`,
    [serviceId, total, successful]
  );
}

describe("Uptime", () => {
  // E5. Fixed by task 0.4, which turns this into a normal test.
  test.failing("E5: 24h uptime uses every check in the window", async () => {
    const serviceId = await insertService();
    await insertChecks(serviceId, 2879, 500);

    const response = await request(app)
      .get(`/v1/services/${serviceId}`)
      .set("Authorization", `Bearer ${await signIn()}`);

    expect(response.body.uptime["24h"]).toBe(17.37);
  });
});
