import path from "path";
import { parseArgs } from "util";
import { collectFacts } from "../evidence/collect";
import { EvidenceLedger } from "../evidence/ledger";
import { heuristicReport } from "../heuristic/report";
import { addScenario, createEvalDatabase } from "./database";
import { Progress } from "./progress";
import { ScenarioSet, loadScenarios } from "./scenarios";
import { EvalResult, format, score } from "./score";

/**
 * Runs the recorded scenarios and scores the reports. Needs `npm run test:infra:up` and `npm run build`.
 *
 *   npm run eval -w @sentinel/ai-worker -- --set development
 *   npm run eval -w @sentinel/ai-worker -- --set held-out --out evals/heuristic-held-out.jsonl
 *
 * The held-out set is only for release decisions. With --out, finished scenarios are not repeated.
 */
async function main(): Promise<void> {
  const { values } = parseArgs({ options: { set: { type: "string", default: "development" }, out: { type: "string" } } });
  if (values.set !== "development" && values.set !== "held-out") throw new Error("--set must be development or held-out");
  const scenarios = loadScenarios(values.set as ScenarioSet);
  const progress = values.out ? new Progress(path.resolve(values.out), { set: values.set, system: "heuristic", model: null, promptVersion: null }) : null;
  const results: EvalResult[] = progress?.results ?? [];
  const database = await createEvalDatabase();
  try {
    for (const { id } of scenarios.filter((scenario) => !progress?.isDone(scenario.id))) {
      const { incidentId } = await addScenario(database.pool, id);
      const ledger = new EvidenceLedger();
      const report = heuristicReport((await collectFacts(database.pool, incidentId, ledger))!);
      const cited = [...report.categoryEvidence, ...report.claims.flatMap(({ evidence }) => evidence)];
      const result: EvalResult = { id, category: report.category, report, evidence: ledger.pick(cited), outcome: "heuristic", requests: 0, tokens: 0, refusedScopes: 0 };
      if (progress) progress.add(result);
      else results.push(result);
    }
    console.log(`${values.set}, heuristic\n${format(score(scenarios, results))}`);
  } finally {
    await database.drop();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
