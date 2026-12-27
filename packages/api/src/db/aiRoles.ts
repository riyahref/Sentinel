import { createHash, createHmac, pbkdf2Sync, randomBytes } from "crypto";
import type { Pool } from "pg";
import { AI_READ_ROLE, AI_WRITE_ROLE, pause } from "@sentinel/platform";

/**
 * What the evidence queries need, column by column. Never add users, sessions or service_api_keys here, nor the
 * url of a service, which can hold a password.
 */
const READ: Record<string, string> = {
  services: "id, name, ai_enabled",
  incidents: "id, service_id, rule_id, summary, opened_at, resolved_at, rule_snapshot, confirmed_category, confirmed_cause",
  checks: "service_id, checked_at, success, status_code, error_code, latency_ms",
  issues: "id, service_id, title, culprit, status, first_seen_at, regressed_at, event_count",
  error_events: "service_id, issue_id, occurred_at, message, stack_trace, route, release",
  deploys: "id, service_id, version, commit_sha, summary, deployed_at",
  service_dependencies: "service_id, depends_on_id",
  runbooks: "id, title, body_md, rule_types, version, search",
  runbook_services: "runbook_id, service_id",
};

const RESULT = "status, status_reason, job_id, attempt, started_at, heuristic_report, model, prompt_version, report, evidence, input_tokens, cached_input_tokens, output_tokens, requests, finished_at";

/** Its own results, the job queue (limited to its queues by migration 011) and one line in the timeline. */
const WRITE = [
  "SELECT (id, name, ai_enabled) ON services",
  "SELECT (id, service_id, opened_at, resolved_at) ON incidents",
  "SELECT ON investigations",
  "INSERT (incident_id, trigger, job_id) ON investigations",
  `UPDATE (${RESULT}) ON investigations`,
  "SELECT, INSERT ON investigation_steps",
  "SELECT, INSERT, UPDATE ON ai_spend",
  "SELECT, INSERT, UPDATE ON jobs",
  "INSERT (incident_id, at, type, actor_type, actor_id, detail) ON incident_events",
];

/** Postgres stores this instead of the password. Sending it keeps the password itself out of the server's log. */
function scramVerifier(password: string): string {
  const salt = randomBytes(16);
  const iterations = 4096;
  const salted = pbkdf2Sync(password.normalize("NFKC"), salt, iterations, 32, "sha256");
  const hmac = (text: string) => createHmac("sha256", salted).update(text).digest();
  const storedKey = createHash("sha256").update(hmac("Client Key")).digest("base64");
  return `SCRAM-SHA-256$${iterations}:${salt.toString("base64")}$${storedKey}:${hmac("Server Key").toString("base64")}`;
}

/**
 * Creates the AI worker's two roles and gives them exactly these rights. Safe to repeat, and repeated at every
 * start, because a restored backup brings neither roles nor rights.
 */
export async function setUpAiRoles(pool: Pool, password: string): Promise<void> {
  const verifier = scramVerifier(password);
  const statements = [AI_READ_ROLE, AI_WRITE_ROLE].flatMap((role) => [
    `DO $$ BEGIN CREATE ROLE ${role}; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END $$`,
    `ALTER ROLE ${role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION PASSWORD '${verifier}'`,
    `REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${role}`,
    `REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM ${role}`,
    `GRANT USAGE ON SCHEMA public TO ${role}`,
  ]);
  statements.push(
    `ALTER ROLE ${AI_READ_ROLE} SET default_transaction_read_only = on`,
    `ALTER ROLE ${AI_READ_ROLE} SET statement_timeout = '2s'`,
    ...Object.entries(READ).map(([table, columns]) => `GRANT SELECT (${columns}) ON ${table} TO ${AI_READ_ROLE}`),
    ...WRITE.map((right) => `GRANT ${right} TO ${AI_WRITE_ROLE}`)
  );
  for (let attempt = 1; ; attempt++) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const statement of statements) await client.query(statement);
      await client.query("COMMIT");
      return;
    } catch (error) {
      await client.query("ROLLBACK");
      // Roles belong to the whole server, and another process may be setting them up at this moment.
      if (attempt === 10 || !/concurrently updated|deadlock detected/.test((error as Error).message)) throw error;
    } finally {
      client.release();
    }
    await pause(50 * attempt + Math.random() * 100);
  }
}
