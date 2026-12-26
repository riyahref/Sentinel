"use client";

import React, { useCallback, useEffect, useState } from "react";
import { FlaskConical, Search } from "lucide-react";
import { Dialog, FIELD } from "@/components/Dialog";
import { ErrorNotice, Loading, Skeleton } from "@/components/ui/Notice";
import { useToast } from "@/components/ui/Toast";
import {
  CAUSES, CauseCategory, IncidentDetail, InvestigationDetail, Verdict, confirmCause, fetchLatestInvestigation, judgeInvestigation, startInvestigation,
} from "@/lib/api";
import { messageOf } from "@/lib/format";
import { ReportText } from "./Report";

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

/** Who wrote the report, and how far to trust it. */
function Origin({ investigation }: { investigation: InvestigationDetail }) {
  const { report, model, status_reason: reason } = investigation;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted">
      {report && (
        <span className="tag">
          <FlaskConical aria-hidden className="h-3.5 w-3.5" />
          Experimental, can be wrong
        </span>
      )}
      <p>
        {report ? `Written by AI (${model}). Check the evidence.` : "Found by fixed rules, without AI. They can be wrong."}
        {!report && reason && ` ${REASONS[reason] ?? reason}`}
      </p>
    </div>
  );
}

function Feedback({ investigation, canEdit, busy, onJudge }: { investigation: InvestigationDetail; canEdit: boolean; busy: boolean; onJudge: (verdict: Verdict) => void }) {
  if (!canEdit) return investigation.feedback && <p className="text-sm text-muted">An admin says: {investigation.feedback}</p>;
  return (
    <div role="group" aria-label="Feedback" className="flex flex-wrap items-center gap-2 text-sm">
      <span className="mr-1">Was this right?</span>
      {VERDICTS.map(([verdict, label]) => {
        const isChosen = investigation.feedback === verdict;
        return (
          <button key={verdict} type="button" aria-pressed={isChosen} disabled={busy} onClick={() => onJudge(verdict)} className={`btn btn-small ${isChosen ? "btn-primary" : ""}`}>
            {label}
          </button>
        );
      })}
    </div>
  );
}

/** What the model asked for. Only admins get it. */
function Steps({ investigation: { steps, requests, input_tokens: input, output_tokens: output } }: { investigation: InvestigationDetail }) {
  if (!steps || steps.length === 0) return null;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-medium text-accent-ink">
        What the model looked up ({steps.length}), {requests} requests, {input + output} tokens
      </summary>
      <ol className="mt-2 space-y-3">
        {steps.map((step) => (
          <li key={`${step.attempt} ${step.seq}`}>
            <code className="break-words font-mono text-[13px]">
              {step.tool} {JSON.stringify(step.input)}
            </code>
            <pre className="mt-1 whitespace-pre-wrap break-words rounded bg-sunken p-3 font-mono text-xs">{step.output}</pre>
          </li>
        ))}
      </ol>
    </details>
  );
}

/** What probably caused the incident and what to do, with the evidence next to each claim. Everything is shown as plain text. */
export function Analysis({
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
  const showToast = useToast();
  /** Undefined until it is loaded, null when there is none. */
  const [investigation, setInvestigation] = useState<InvestigationDetail | null | undefined>();
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const load = useCallback(async () => {
    try {
      setInvestigation(await fetchLatestInvestigation(incident.id));
      setLoadError(null);
    } catch (problem) {
      setLoadError(messageOf(problem));
    }
  }, [incident.id]);
  useEffect(() => void load(), [load, version]);

  const change = async (request: () => Promise<void>, done: string) => {
    setBusy(true);
    setActionError(null);
    try {
      await request();
      showToast(done);
      await load();
    } catch (problem) {
      setActionError(messageOf(problem));
    }
    setBusy(false);
  };

  const isActive = investigation?.status === "queued" || investigation?.status === "running";
  const report = investigation?.report ?? investigation?.heuristic_report;

  return (
    <section aria-label="Analysis" className="panel">
      <div className="space-y-5 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Why it happened</h2>
          {canEdit && (
            <button type="button" onClick={() => void change(() => startInvestigation(incident.id), "Investigation started")} disabled={busy || isActive} aria-busy={busy} className="btn btn-small">
              <Search aria-hidden className="h-3.5 w-3.5" />
              Investigate with AI
            </button>
          )}
        </div>
        {loadError && <ErrorNotice title="The analysis didn't load." message={loadError} onRetry={() => void load()} />}
        {actionError && (
          <p role="alert" className="text-sm font-medium text-bad">
            {actionError}
          </p>
        )}
        {investigation === undefined && !loadError && (
          <Loading label="Loading the analysis">
            <Skeleton className="h-7 w-60 max-w-full" />
            <Skeleton className="mt-4 h-16 w-full" />
          </Loading>
        )}
        {investigation === null && (
          <p className="text-sm text-muted">
            {incident.resolved_at ? "This incident was not analysed." : "Sentinel is collecting evidence. The first analysis appears about a minute after the incident opened."}
          </p>
        )}
        {isActive && (
          <p role="status" className="text-sm">
            A model is looking at the evidence. This takes up to 6 minutes, and the result appears here by itself.
          </p>
        )}
        {report && investigation && (
          <>
            <Origin investigation={investigation} />
            <div key={`${investigation.id} ${investigation.status}`} className="animate-appear">
              <ReportText report={report} evidence={investigation.evidence} />
            </div>
            {!isActive && <Feedback investigation={investigation} canEdit={canEdit} busy={busy} onJudge={(verdict) => void change(() => judgeInvestigation(investigation.id, verdict), "Answer saved")} />}
            <Steps investigation={investigation} />
          </>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-4 text-sm sm:px-6">
        <p className="min-w-0 flex-1 basis-56 break-words">
          {incident.confirmed_category ? (
            <>
              <strong className="font-semibold">Confirmed cause:</strong> {CAUSES[incident.confirmed_category]}. {incident.confirmed_cause}
            </>
          ) : (
            <span className="text-muted">Nobody has confirmed the cause yet.</span>
          )}
        </p>
        {canEdit && (
          <button type="button" onClick={() => setConfirming(true)} className="btn btn-small">
            {incident.confirmed_category ? "Change the cause" : "Confirm the cause"}
          </button>
        )}
      </div>
      {confirming && (
        <ConfirmDialog
          incident={incident}
          suggested={report?.category}
          onClose={() => setConfirming(false)}
          onSaved={(changed) => {
            onIncident(changed);
            showToast("Cause saved");
          }}
        />
      )}
    </section>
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
    <Dialog title="Confirm the cause" submitLabel="Save cause" onSubmit={save} onClose={onClose}>
      <p className="text-sm text-muted">Whoever looks at the next incident of this alert rule sees it, and so does the analysis.</p>
      <label className="label">
        Category
        <select value={category} onChange={(event) => setCategory(event.target.value as CauseCategory)} className={FIELD}>
          {Object.entries(CAUSES).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="label">
        What happened
        <textarea required maxLength={1000} rows={4} value={cause} onChange={(event) => setCause(event.target.value)} className={FIELD} />
      </label>
    </Dialog>
  );
}
