import bcrypt from "bcryptjs";
import { randomUUID } from "crypto";
import request from "supertest";
import app from "../app";
import { pool } from "../config/db";

/** The first operator account, with a password generated for this run by test-support/globalSetup.js. */
export const operator = {
  email: process.env.SENTINEL_ADMIN_EMAIL as string,
  password: process.env.SENTINEL_ADMIN_PASSWORD as string,
};

/** Adds an account and signs it in. Returns what a test needs to act as this user. */
export async function signInAs(role: "admin" | "viewer", email = `${role}-${randomUUID()}@sentinel.test`) {
  const { rows } = await pool.query("INSERT INTO users (email, password_hash, role) VALUES ($1, $2, $3) RETURNING id", [
    email,
    await bcrypt.hash(operator.password, 4),
    role,
  ]);
  const { body } = await request(app).post("/v1/auth/login").send({ email, password: operator.password });
  return { id: rows[0].id as string, email, headers: { Authorization: `Bearer ${body.accessToken}` } };
}
