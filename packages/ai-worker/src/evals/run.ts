import { randomUUID } from "crypto";
import path from "path";
import { parseArgs } from "util";
import type { Pool } from "pg";
import { AiLimits, hasRoomForRun, readAiLimits, usedByRun } from "@sentinel/platform";
import { renderBundle } from "../agent/bundle";
import { FallbackReason, investigate } from "../agent/investigate";
import { databaseLimiter } from "../agent/limiter";
import { collectFacts } from "../evidence/collect";
import { EvidenceLedger } from "../evidence/ledger";
import { heuristicReport } from "../heuristic/report";
import { GroqProvider } from "../model/groq";
import { ModelProvider, estimateTokens } from "../model/provider";
import { PROMPT_VERSION } from "../prompts/investigate/v1";
import { citedEvidence } from "../services/investigationService";
import { addScenario, createEvalDatabase } from "./database";
import { createFakeModel } from "./fakeModel";
import { Progress } from "./progress";
import { ScenarioSet, loadScenarios } from "./scenarios";
import { EvalResult, format, score } from "./score";

/** The run couldn't be judged, because the provider or a limit stopped it. It is repeated another time. */
const NOT_JUDGED: FallbackReason[] = ["daily_limit", "minute_limit", "rate_limited", "provider_unavailable", "provider_rejected", "time_limit"];

interface Settings {
  provider: ModelProvider | null;
  limits: AiLimits;
}

/** The limits of the free plan. The fake model has none per minute, unless they are set. */
function settingsOf(system: string): Settings {
  const limits = readAiLimits();
  if (system === "heuristic") return { provider: null, limits };
  if (system === "fake") {
    const wide = { tokensPerMinute: 1_000_000, requestsPerMinute: 1000, tokensPerDay: 100_000_000, requestsPerDay: 100_000 };
    const names = { tokensPerMinute: "AI_TOKENS_PER_MINUTE", requestsPerMinute: "AI_REQUESTS_PER_MINUTE", tokensPerDay: "AI_TOKENS_PER_DAY", requestsPerDay: "AI_REQUESTS_PER_DAY" };
    return { provider: createFakeModel(), limits: Object.fromEntries(Object.entries(wide).map(([key, value]) => [key, process.env[names[key as keyof AiLimits]] ? limits[key as keyof AiLimits] : value])) as unknown as AiLimits };
  }
  if (system !== "groq") throw new Error("--system must be heuristic, fake or groq");
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error("GROQ_API_KEY is not set");
  return { provider: new GroqProvider(key, process.env.GROQ_MODEL || "openai/gpt-oss-120b", process.env.GROQ_BASE_URL || "https://api.groq.com/openai/v1"), limits };
}

/** Null when a limit or the provider stopped it. */
async function runScenario(pool: Pool, id: string, { provider, limits }: Settings, progress: Progress | null): Promise<EvalResult | null> {
  const { incidentId } = await addScenario(pool, id);
  const ledger = new EvidenceLedger();
  const facts = (await collectFacts(pool, incidentId, ledger))!;
  const heuristic = heuristicReport(facts);
  const result = (report: typeof heuristic, outcome: string, used = { requests: 0, tokens: 0 }, refusedScopes = 0): EvalResult => ({
    id, category: report.category, report, evidence: citedEvidence(ledger, facts, report), outcome, ...used, refusedScopes,
    bundleTokens: estimateTokens(renderBundle(facts, ledger, heuristic, new Set())),
  });
  if (!provider) return result(heuristic, "heuristic");

  const runId = randomUUID();
  const { outcome, refusedScopes } = await investigate({
    db: pool, provider, facts, ledger, heuristic, limiter: databaseLimiter(pool, runId, limits), onStep: async () => {}, signal: new AbortController().signal,
  });
  const used = await usedByRun(pool, runId);
  if (outcome.status === "completed") return result(outcome.report, "completed", used, refusedScopes);
  if (NOT_JUDGED.includes(outcome.reason)) {
    if (used.requests > 0) progress?.addUsage(used);
    console.log(`${id} was stopped: ${outcome.reason}`);
    return null;
  }
  // People would see the report of the fixed rules, so that is what counts.
  return result(heuristic, outcome.reason, used, refusedScopes);
}

const middle = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const sizes = (name: string, values: number[]) => `${name}: middle ${middle(values)}, largest ${Math.max(...values)}`;

/**
 * Runs the recorded scenarios and scores the reports. Needs `npm run test:infra:up` and `npm run build`.
 *
 *   npm run eval -w @sentinel/ai-worker -- --set development
 *   npm run eval -w @sentinel/ai-worker -- --set development --system fake
 *   npm run eval -w @sentinel/ai-worker -- --set held-out --system groq --out evals/groq-held-out.jsonl
 *
 * The held-out set is only for release decisions, and "groq" sends the recordings to the real provider. With --out,
 * a run that ends at the limit of a day goes on with the same command later, without repeating what is finished.
 */
async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { set: { type: "string", default: "development" }, system: { type: "string", default: "heuristic" }, out: { type: "string" }, only: { type: "string" } },
  });
  if (values.set !== "development" && values.set !== "held-out") throw new Error("--set must be development or held-out");
  if (values.system === "groq" && !values.out) throw new Error("--system groq needs --out, so nothing that was paid for with the limit is lost");
  const settings = settingsOf(values.system);
  const scenarios = loadScenarios(values.set as ScenarioSet).filter(({ id }) => !values.only || values.only.split(",").includes(id));
  const model = settings.provider?.model ?? null;
  const progress = values.out ? new Progress(path.resolve(values.out), { set: values.set, system: values.system, model, promptVersion: model && PROMPT_VERSION }) : null;
  const results: EvalResult[] = progress?.results ?? [];
  const database = await createEvalDatabase();
  const started = Date.now();
  let isComplete = true;
  try {
    // This database is new, so it learns what earlier parts of the run have used.
    for (const { at, requests, tokens } of progress?.usage ?? []) {
      await database.pool.query(
        `INSERT INTO ai_spend (day, purpose, ref_id, attempt, reserved_requests, reserved_tokens, spent_requests, spent_tokens, reserved_at, settled_at)
         VALUES ($1::timestamptz::date, 'investigation', gen_random_uuid(), 1, $2, $3, $2, $3, $1, $1)`,
        [at, requests, tokens]
      );
    }
    for (const { id } of scenarios.filter((scenario) => !progress?.isDone(scenario.id))) {
      const hasRoom = !settings.provider || (await hasRoomForRun(database.pool, settings.limits));
      const result = hasRoom ? await runScenario(database.pool, id, settings, progress) : null;
      if (!result) {
        isComplete = false;
        break;
      }
      if (progress) progress.add(result);
      else results.push(result);
    }
    console.log(`${values.set}, ${values.system}${model ? ` (${model}, ${PROMPT_VERSION})` : ""}\n${format(score(scenarios, results))}`);
    console.log(sizes("Tokens of the evidence at the start (estimated)", results.map(({ bundleTokens }) => bundleTokens ?? 0)));
    if (model) console.log(`${sizes("Tokens of a run", results.map(({ tokens }) => tokens))}\n${sizes("Requests of a run", results.map(({ requests }) => requests))}\nOutside the incident, refused: ${results.reduce((sum, { refusedScopes }) => sum + refusedScopes, 0)}`);
    console.log(`${Math.round((Date.now() - started) / 1000)}s`);
    if (!isComplete) {
      console.log(`Stopped after ${results.length} of ${scenarios.length}. Repeat the command later to go on.`);
      process.exitCode = 3;
    }
  } finally {
    await database.drop();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
