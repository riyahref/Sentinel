import React from "react";
import { CAUSES, InvestigationDetail, Report } from "@/lib/api";

type EvidenceById = InvestigationDetail["evidence"];

const EVIDENCE_NAMES: Record<string, string> = {
  checks: "Checks", issue: "Error", deploy: "Deploy", incident: "Other incident", runbook: "Runbook", past_cause: "Earlier incident",
};

function TextList({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <h4 className="text-sm font-semibold">{title}</h4>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-muted">
        {items.map((item, n) => (
          <li key={n} className="break-words">{item}</li>
        ))}
      </ul>
    </div>
  );
}

/** The answers in the order somebody asks for them: why, what to do, and how it is known. All of it is plain text. */
export function ReportText({ report, evidence }: { report: Report; evidence: EvidenceById }) {
  const known = (ids: string[]) => ids.filter((id) => evidence[id]);
  return (
    <div className="space-y-6">
      <div>
        <p className="text-2xl font-light leading-snug">{report.category === "insufficient_evidence" ? "No cause found" : `Likely cause: ${CAUSES[report.category]}`}</p>
        <p className="mt-0.5 text-sm text-muted">Confidence: {report.confidence}</p>
        <p className="mt-3 max-w-[68ch] whitespace-pre-wrap break-words">{report.summary}</p>
      </div>

      {report.nextSteps.length > 0 && (
        <div className="rounded-md border border-line bg-sunken p-4">
          <h3 className="font-semibold">What to do next</h3>
          <ol className="mt-2 list-decimal space-y-2 pl-5 marker:font-semibold">
            {report.nextSteps.map((step, n) => (
              <li key={n} className="break-words">
                {step.text}
                {step.runbookEvidence && evidence[step.runbookEvidence] && (
                  <details className="mt-1 text-sm">
                    <summary className="cursor-pointer font-medium text-accent-ink">Show the part that fits</summary>
                    <p className="mt-1.5 whitespace-pre-wrap break-words text-ink">{evidence[step.runbookEvidence].text}</p>
                  </details>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}

      {report.claims.length > 0 && (
        <div>
          <h3 className="font-semibold">Why this is likely</h3>
          <ul aria-label="Findings" className="mt-2 divide-y divide-line border-y border-line">
            {report.claims.map((claim, n) => (
              <li key={n} className="py-3">
                <p className="break-words">{claim.text}</p>
                {known(claim.evidence).map((id) => (
                  <details key={id} className="mt-1 text-sm">
                    <summary className="cursor-pointer font-medium text-accent-ink">
                      Evidence {id}, {(EVIDENCE_NAMES[evidence[id].kind] ?? evidence[id].kind).toLowerCase()}
                    </summary>
                    <p className="mt-1.5 whitespace-pre-wrap break-words rounded bg-sunken p-3 text-[13px] leading-5">{evidence[id].text}</p>
                  </details>
                ))}
              </li>
            ))}
          </ul>
        </div>
      )}

      {report.alternatives.length + report.missingEvidence.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-medium text-accent-ink">Other causes, and what is missing</summary>
          <div className="mt-3 space-y-4">
            <TextList title="Less likely" items={report.alternatives.map((other) => `${CAUSES[other.category]}: ${other.whyLessLikely}`)} />
            <TextList title="Would have helped" items={report.missingEvidence} />
          </div>
        </details>
      )}
    </div>
  );
}
