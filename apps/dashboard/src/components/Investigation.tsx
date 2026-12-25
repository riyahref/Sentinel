"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Search } from "lucide-react";
import {
  CAUSES, CauseCategory, IncidentDetail, InvestigationDetail, Report, Verdict, confirmCause, fetchLatestInvestigation, judgeInvestigation, startInvestigation,
} from "@/lib/api";
import { Dialog, FIELD } from "./Dialog";

const REASONS: Record<string, string> = {
  ai_disabled: "AI investigations are switched off for this service or this installation.",
  no_key: "AI is switched on, but the server has no key for the model.",
  resolved: "The incident was over before a model looked at it.",
  cooling_down: "A model looked at another incident of this service less than 30 minutes ago.",
  daily_limit: "The daily limit for AI is reached.",
  minute_limit: "The limit for AI was reached and waiting would have taken too long.",
  rate_limited: "The model's provider asked to wait longer than the investigation may take.",
  run_limit: "The investigation reached its own limit.",
  time_limit: "The investigation took too long.",
  provider_unavailable: "The model could not be reached.",
  provider_rejected: "The model's provider refused the request. An admin should check the key and the model.",
  invalid_report: "The model gave no usable report.",
  report_too_long: "The model's report was cut off.",
  crashed: "The investigation was interrupted twice.",
  internal_error: "The investigation failed. The log of the ai-worker says why.",
};
const VERDICTS: Array<[Verdict, string]> = [["correct", "Correct"], ["partly", "Partly"], ["wrong", "Wrong"]];
const SMALL_BUTTON = "px-3 py-1.5 rounded-xl text-xs font-semibold disabled:opacity-50";

/** What probably caused the incident, with the evidence next to each claim. Everything is shown as plain text. */
export function Investigation({
  incident,
  version,
  canEdit,
  onIncident,
}: {
  incident: IncidentDetail;
  /** Another number loads the analysis again. */
  version: number;
  canEdit: boolean;
  onIncident: (incident: IncidentDetail) => void;
}) {
  const [investigation, setInvestigation] = useState<InvestigationDetail | null | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const load = useCallback(async () => {
    try {
      setInvestigation(await fetchLatestInvestigation(incident.id));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load the analysis");
    }
  }, [incident.id]);
  useEffect(() => void load(), [load, version]);

  const change = async (request: Promise<void>) => {
    setBusy(true);
    try {
      await request;
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The request failed");
    }
    setBusy(false);
  };

  const isActive = investigation?.status === "queued" || investigation?.status === "running";
  const report = investigation?.report ?? investigation?.heuristic_report;

  return (
    <section aria-label="Analysis" className="glass-panel p-6 rounded-2xl space-y-4 text-sm text-slate-300">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-white flex items-center gap-2">
          <Search className="w-5 h-5 text-blue-400" />
          Analysis
        </h2>
        {canEdit && (
          <button
            onClick={() => void change(startInvestigation(incident.id))}
            disabled={busy || isActive}
            className={`${SMALL_BUTTON} bg-blue-600 hover:bg-blue-500 text-white`}
          >
            Investigate with AI
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-red-400">
          {error}
        </p>
      )}
      {investigation === null && (
        <p className="text-xs text-slate-400">
          {incident.resolved_at ? "This incident was not analysed." : "The first analysis appears about a minute after the incident opened."}
        </p>
      )}
      {isActive && <p role="status">A model is looking at the evidence. This takes up to 6 minutes.</p>}
      {report && investigation && (
        <>
          <p className="text-xs text-slate-400">
            {investigation.report ? `Written by AI (${investigation.model}). It can be wrong, so check the evidence.` : "Found by fixed rules, without AI."}
            {!investigation.report && investigation.status_reason && ` ${REASONS[investigation.status_reason] ?? investigation.status_reason}`}
          </p>
          <ReportText report={report} evidence={investigation.evidence} />
          {!isActive && (
            <div className="flex flex-wrap items-center gap-2 text-xs" role="group" aria-label="Feedback">
              {canEdit ? (
                <>
                  <span>Was this right?</span>
                  {VERDICTS.map(([verdict, label]) => (
                    <button
                      key={verdict}
                      aria-pressed={investigation.feedback === verdict}
                      disabled={busy}
                      onClick={() => void change(judgeInvestigation(investigation.id, verdict))}
                      className={`${SMALL_BUTTON} ${investigation.feedback === verdict ? "bg-blue-600 text-white" : "bg-slate-800 hover:bg-slate-700 text-slate-200"}`}
                    >
                      {label}
                    </button>
                  ))}
                </>
              ) : (
                investigation.feedback && <span>An admin says: {investigation.feedback}</span>
              )}
            </div>
          )}
          {investigation.steps && investigation.steps.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer text-slate-400">
                What the model looked up ({investigation.steps.length}), {investigation.requests} requests, {investigation.input_tokens + investigation.output_tokens} tokens
              </summary>
              <ol className="space-y-2 mt-2">
                {investigation.steps.map((step) => (
                  <li key={`${step.attempt} ${step.seq}`}>
                    <code>
                      {step.tool} {JSON.stringify(step.input)}
                    </code>
                    <pre className="whitespace-pre-wrap break-words text-slate-400">{step.output}</pre>
                  </li>
                ))}
              </ol>
            </details>
          )}
        </>
      )}
      <div className="border-t border-slate-800 pt-4 flex flex-wrap items-center justify-between gap-3">
        <p>
          {incident.confirmed_category ? (
            <>
              <strong className="text-white">Confirmed cause:</strong> {CAUSES[incident.confirmed_category]}. {incident.confirmed_cause}
            </>
          ) : (
            <span className="text-xs text-slate-400">Nobody has confirmed a cause yet.</span>
          )}
        </p>
        {canEdit && (
          <button onClick={() => setConfirming(true)} className={`${SMALL_BUTTON} bg-slate-800 hover:bg-slate-700 text-slate-200`}>
            {incident.confirmed_category ? "Change Cause" : "Confirm Cause"}
          </button>
        )}
      </div>
      {confirming && <ConfirmDialog incident={incident} suggested={report?.category} onClose={() => setConfirming(false)} onSaved={onIncident} />}
    </section>
  );
}

function ReportText({ report, evidence }: { report: Report; evidence: InvestigationDetail["evidence"] }) {
  const shown = (ids: string[]) => ids.filter((id) => evidence[id]);
  return (
    <div className="space-y-4">
      <div>
        <p className="text-base font-bold text-white">{report.category === "insufficient_evidence" ? "No cause found" : `Likely cause: ${CAUSES[report.category]}`}</p>
        <p className="text-xs text-slate-400">Confidence: {report.confidence}</p>
        <p className="mt-2 whitespace-pre-wrap break-words">{report.summary}</p>
      </div>
      {report.claims.length > 0 && (
        <ul aria-label="Findings" className="space-y-3">
          {report.claims.map((claim, n) => (
            <li key={n} className="border-l-2 border-slate-700 pl-3">
              <p className="break-words">{claim.text}</p>
              {shown(claim.evidence).map((id) => (
                <details key={id} className="text-xs text-slate-400">
                  <summary className="cursor-pointer">
                    Evidence {id}, {evidence[id].kind.replace("_", " ")}
                  </summary>
                  <p className="whitespace-pre-wrap break-words mt-1">{evidence[id].text}</p>
                </details>
              ))}
            </li>
          ))}
        </ul>
      )}
      <TextList title="What to do next" items={report.nextSteps.map((step) => (step.runbookEvidence && evidence[step.runbookEvidence] ? `${step.text} (${evidence[step.runbookEvidence].text})` : step.text))} />
      <TextList title="Less likely" items={report.alternatives.map((other) => `${CAUSES[other.category]}: ${other.whyLessLikely}`)} />
      <TextList title="Would have helped" items={report.missingEvidence} />
    </div>
  );
}

function TextList({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <h3 className="text-xs font-bold text-white">{title}</h3>
      <ul className="list-disc pl-5 space-y-1">
        {items.map((item, n) => (
          <li key={n} className="break-words">
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ConfirmDialog({
  incident,
  suggested,
  onClose,
  onSaved,
}: {
  incident: IncidentDetail;
  suggested?: CauseCategory;
  onClose: () => void;
  onSaved: (incident: IncidentDetail) => void;
}) {
  const [category, setCategory] = useState<CauseCategory>(incident.confirmed_category ?? suggested ?? "insufficient_evidence");
  const [cause, setCause] = useState(incident.confirmed_cause ?? "");
  const save = async () => {
    onSaved(await confirmCause(incident.id, category, cause));
    onClose();
  };
  return (
    <Dialog title="Confirm Cause" submitLabel="Save Cause" submitClass="bg-blue-600 hover:bg-blue-500" onSubmit={save} onClose={onClose}>
      <p className="text-xs text-slate-400">Later investigations of the same alert rule are shown this.</p>
      <label className="block text-xs font-semibold text-slate-300 space-y-1">
        <span>Category</span>
        <select value={category} onChange={(event) => setCategory(event.target.value as CauseCategory)} className={FIELD}>
          {Object.entries(CAUSES).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-xs font-semibold text-slate-300 space-y-1">
        <span>What happened</span>
        <textarea required maxLength={1000} rows={4} value={cause} onChange={(event) => setCause(event.target.value)} className={FIELD} />
      </label>
    </Dialog>
  );
}
