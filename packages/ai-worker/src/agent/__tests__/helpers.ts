import path from "path";
import { Pool } from "pg";
import { InvestigationReport } from "@sentinel/shared";
import { AI_READ_ROLE, AI_WRITE_ROLE, aiDatabasePassword, aiDatabaseUrl } from "@sentinel/platform";
import { setUpAiRoles } from "../../../../api/src/db/aiRoles";
import { runMigrations } from "../../../../api/src/db/migrate";

export interface Databases {
  owner: Pool;
  read: Pool;
  write: Pool;
  end(): Promise<void>;
}

/** The owner for the setup and the checks, and the two roles the worker really has. */
export async function connect(): Promise<Databases> {
  const url = process.env.DATABASE_URL as string;
  const owner = new Pool({ connectionString: url });
  await runMigrations(owner, path.resolve(__dirname, "../../../../api/src/db/migrations"));
  await setUpAiRoles(owner, aiDatabasePassword());
  const [read, write] = [AI_READ_ROLE, AI_WRITE_ROLE].map((role) => new Pool({ connectionString: aiDatabaseUrl(url, role, aiDatabasePassword()) }));
  return { owner, read, write, end: async () => void (await Promise.all([owner.end(), read.end(), write.end()])) };
}

/** An answer that never comes. Ends like fetch does, also when the signal was aborted before. */
export const never = (signal: AbortSignal) =>
  new Promise<never>((_resolve, reject) => (signal.aborted ? reject(signal.reason) : signal.addEventListener("abort", () => reject(signal.reason))));

export const WIPE = "TRUNCATE services, incidents, alert_rules, runbooks, jobs, ai_spend, investigations CASCADE";

export const report = (change: Partial<InvestigationReport> = {}): string =>
  JSON.stringify({
    category: "application_bug", categoryEvidence: ["E2"], summary: "SVC1 has a bug.", confidence: "medium",
    claims: [{ text: "A new error in SVC1", evidence: ["E2"] }], alternatives: [], nextSteps: [], missingEvidence: [], ...change,
  });
