"use strict";

/**
 * Gives every incident of the demo the report that the fixed rules would have written a minute after it opened.
 * It uses the code of the ai-worker, so the reports are real ones about invented data. No model is involved.
 */

const { Client } = require("pg");
const { collectFacts } = require("/app/packages/ai-worker/dist/evidence/collect");
const { withNames } = require("/app/packages/ai-worker/dist/evidence/describe");
const { EvidenceLedger } = require("/app/packages/ai-worker/dist/evidence/ledger");
const { heuristicReport } = require("/app/packages/ai-worker/dist/heuristic/report");
const { citedEvidence } = require("/app/packages/ai-worker/dist/services/investigationService");

/** Puts the names of the services into every text of a report. */
function withNamesInside(value, services) {
  if (typeof value === "string") return withNames(value, services);
  if (Array.isArray(value)) return value.map((item) => withNamesInside(item, services));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withNamesInside(item, services)]));
  return value;
}

async function main() {
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  const { rows } = await db.query("SELECT id, opened_at FROM incidents ORDER BY opened_at");
  for (const { id, opened_at: openedAt } of rows) {
    const at = new Date(openedAt.getTime() + 61_000);
    const ledger = new EvidenceLedger();
    const facts = await collectFacts(db, id, ledger, at);
    const report = heuristicReport(facts);
    await db.query(
      `INSERT INTO investigations (incident_id, trigger, status, status_reason, heuristic_report, evidence, created_at, finished_at)
       VALUES ($1, 'auto', 'skipped', 'ai_disabled', $2, $3, $4, $4)`,
      [id, JSON.stringify(withNamesInside(report, facts.services)), JSON.stringify(citedEvidence(ledger, facts, report)), at]
    );
  }
  console.log(`Wrote ${rows.length} reports of the fixed rules.`);
  await db.end();
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
