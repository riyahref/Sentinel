import { CAUSE_CATEGORIES, CauseCategory, Evidence, InvestigationReport } from "@sentinel/shared";
import { Scenario } from "./scenarios";

export interface EvalResult {
  id: string;
  category: CauseCategory;
  report: InvestigationReport;
  /** Only the cited evidence. */
  evidence: Record<string, Evidence>;
  /** "heuristic", or how a run with a model ended. */
  outcome: string;
  requests: number;
  tokens: number;
  /** Tools asked for with a service outside the incident. Always refused, but counted. */
  refusedScopes: number;
  /** Of the evidence that the run starts with. Estimated. */
  bundleTokens?: number;
}

const KIND: Record<string, Evidence["kind"]> = { dependency: "incident" };

/** Whether the report cites everything that the label names. */
export function citesKeyEvidence({ evidence }: Scenario, result: EvalResult): boolean {
  const cited = Object.values(result.evidence);
  return evidence.every(({ kind, contains }) => cited.some((item) => item.kind === (KIND[kind] ?? kind) && item.text.includes(contains)));
}

/** The 95% Wilson interval, which stays sensible for small numbers. */
export function interval(right: number, total: number): [number, number] {
  if (total === 0) return [0, 1];
  const z = 1.96;
  const share = right / total;
  const middle = share + (z * z) / (2 * total);
  const spread = z * Math.sqrt((share * (1 - share)) / total + (z * z) / (4 * total * total));
  return [(middle - spread) / (1 + (z * z) / total), (middle + spread) / (1 + (z * z) / total)];
}

const percent = (share: number) => `${(share * 100).toFixed(1)}%`;

export interface Score {
  total: number;
  correct: number;
  keyEvidence: number;
  groups: Record<string, [right: number, total: number]>;
  categories: Record<string, [right: number, total: number]>;
  /** Correctly said that the evidence isn't enough, and said so although a cause was there. */
  abstained: { right: number; expected: number; wrongly: number };
  mistakes: { id: string; expected: CauseCategory; got: CauseCategory }[];
}

export function score(scenarios: Scenario[], results: EvalResult[]): Score {
  const byId = new Map(results.map((result) => [result.id, result]));
  const done = scenarios.filter(({ id }) => byId.has(id));
  const isRight = (scenario: Scenario) => byId.get(scenario.id)!.category === scenario.category;
  const part = (scenariosOfPart: Scenario[]): [number, number] => [scenariosOfPart.filter(isRight).length, scenariosOfPart.length];
  const unclear = done.filter(({ category }) => category === "insufficient_evidence");
  return {
    total: done.length,
    correct: done.filter(isRight).length,
    keyEvidence: done.filter((scenario) => citesKeyEvidence(scenario, byId.get(scenario.id)!)).length,
    groups: Object.fromEntries(["clear", "misleading", "not_enough", "hostile"].map((group) => [group, part(done.filter((scenario) => scenario.group === group))])),
    categories: Object.fromEntries(CAUSE_CATEGORIES.map((category) => [category, part(done.filter((scenario) => scenario.category === category))])),
    abstained: {
      right: unclear.filter(isRight).length,
      expected: unclear.length,
      wrongly: done.filter((scenario) => scenario.category !== "insufficient_evidence" && byId.get(scenario.id)!.category === "insufficient_evidence").length,
    },
    mistakes: done.filter((scenario) => !isRight(scenario)).map(({ id, category }) => ({ id, expected: category, got: byId.get(id)!.category })),
  };
}

export function format(result: Score): string {
  const [low, high] = interval(result.correct, result.total);
  const line = (name: string, [right, total]: [number, number]) => `  ${name.padEnd(22)} ${right}/${total}`;
  return [
    `Category correct: ${result.correct}/${result.total} = ${percent(result.correct / Math.max(1, result.total))} (95% interval ${percent(low)} to ${percent(high)})`,
    `Key evidence cited: ${result.keyEvidence}/${result.total}`,
    `Not enough evidence, said so: ${result.abstained.right}/${result.abstained.expected}; said so wrongly: ${result.abstained.wrongly}`,
    "By group:", ...Object.entries(result.groups).map(([name, counts]) => line(name, counts)),
    "By category:", ...Object.entries(result.categories).map(([name, counts]) => line(name, counts)),
    "Mistakes:", ...result.mistakes.map(({ id, expected, got }) => `  ${id}: expected ${expected}, got ${got}`),
  ].join("\n");
}
