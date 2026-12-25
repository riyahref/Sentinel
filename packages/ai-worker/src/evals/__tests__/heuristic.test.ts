import path from "path";
import { Pool } from "pg";
import { reportSchema } from "@sentinel/shared";
import { runMigrations } from "../../../../api/src/db/migrate";
import { WIPE } from "../../agent/__tests__/helpers";
import { collectFacts } from "../../evidence/collect";
import { EvidenceLedger } from "../../evidence/ledger";
import { heuristicReport } from "../../heuristic/report";
import { insertRecording, loadRecording, loadScenarios } from "../scenarios";

let pool: Pool;

beforeAll(async () => {
  pool = new Pool({ connectionString: process.env.DATABASE_URL });
  await runMigrations(pool, path.resolve(__dirname, "../../../../api/src/db/migrations"));
  await pool.query(WIPE);
});
afterAll(() => pool.end());

// The held-out set is left out on purpose: seeing its result here would be a way to tune on it.
it.each(loadScenarios("development").map((scenario) => [scenario.id, scenario] as const))("finds the cause of %s", async (id, { category }) => {
  const { incidentId, serviceId } = await insertRecording(pool, loadRecording(id));
  const ledger = new EvidenceLedger();
  const facts = (await collectFacts(pool, incidentId, ledger))!;
  const report = heuristicReport(facts);
  expect(report.category).toBe(category);
  expect(reportSchema.parse(report)).toEqual(report);
  // Every citation is real, and no service outside the incident was read.
  const allowed = [serviceId, ...facts.services.map((service) => service.id), null];
  for (const evidence of [...report.categoryEvidence, ...report.claims.flatMap((claim) => claim.evidence)]) expect(allowed).toContain(ledger.get(evidence)?.serviceId);
});

it("knows nothing about an incident that doesn't exist", async () => {
  expect(await collectFacts(pool, "00000000-0000-0000-0000-000000000000", new EvidenceLedger())).toBeNull();
});
