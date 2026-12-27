import { InvestigationReport, reportSchema } from "@sentinel/shared";
import { EvidenceLedger } from "../evidence/ledger";
import { cleanText } from "../evidence/redact";
import { namesExhaustedResource } from "../heuristic/report";

const NOTHING_SUPPORTED = "The evidence that Sentinel has doesn't explain this incident.";

const clean = (value: unknown): unknown => {
  if (typeof value === "string") return cleanText(value, 1000);
  if (Array.isArray(value)) return value.map(clean);
  return value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, clean(inner)])) : value;
};

/**
 * Turns the model's answer into a report, or returns null when it isn't one. What refers to evidence that this
 * run never showed is removed. That proves a citation is real, not that it supports the claim.
 */
export function checkReport(answer: string, ledger: EvidenceLedger, shown: Set<string>): InvestigationReport | null {
  let json: unknown;
  try {
    json = JSON.parse(answer);
  } catch {
    return null;
  }
  const parsed = reportSchema.safeParse(clean(json));
  if (!parsed.success) return null;
  const isKnown = (id: string) => shown.has(id) && ledger.has(id);
  const known = (ids: string[]) => [...new Set(ids)].filter(isKnown);
  const report = parsed.data;
  const claims = report.claims.map((claim) => ({ ...claim, evidence: known(claim.evidence) })).filter((claim) => claim.evidence.length > 0);
  const checked: InvestigationReport = {
    ...report,
    categoryEvidence: known(report.categoryEvidence),
    claims,
    nextSteps: report.nextSteps.map((step) => {
      const isRunbook = step.runbookEvidence !== null && isKnown(step.runbookEvidence) && ledger.get(step.runbookEvidence)?.kind === "runbook";
      return isRunbook ? step : { ...step, runbookEvidence: null };
    }),
  };
  const evidence = checked.categoryEvidence.map((id) => ledger.get(id)!);
  const unsupported =
    claims.length === 0 ||
    checked.categoryEvidence.length === 0 ||
    // Sentinel has no figures of the host, so only an error can say so.
    (checked.category === "resource_exhaustion" && !evidence.some(({ kind, text }) => kind === "issue" && namesExhaustedResource(text)));
  if (checked.category === "insufficient_evidence") return { ...checked, confidence: "low" };
  if (unsupported) return { ...checked, category: "insufficient_evidence", categoryEvidence: [], summary: NOTHING_SUPPORTED, confidence: "low" };
  const kinds = new Set([...evidence, ...claims.flatMap((claim) => claim.evidence.map((id) => ledger.get(id)!))].map(({ kind }) => kind));
  return checked.confidence === "high" && kinds.size < 2 ? { ...checked, confidence: "medium" } : checked;
}
