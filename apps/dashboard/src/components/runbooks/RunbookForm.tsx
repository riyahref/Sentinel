"use client";

import React, { useEffect, useState } from "react";
import { ServicePicker } from "@/components/ui/ServicePicker";
import { AlertRuleType, Runbook, RunbookText, saveRunbook } from "@/lib/api";
import { messageOf } from "@/lib/format";
import { RULE_TYPES } from "@/lib/rules";

const MOST_SERVICES = 100;
const LONGEST = 50_000;

const PLACEHOLDER = `1. Open the status page of the provider.
2. Restart the worker: kubectl rollout restart deploy/worker
3. If it still fails after 5 minutes, call the database team.`;

const textOf = (runbook?: Runbook): RunbookText => ({
  title: runbook?.title ?? "",
  bodyMd: runbook?.body_md ?? "",
  ruleTypes: runbook?.rule_types ?? [],
  serviceIds: runbook?.service_ids ?? [],
});

/** Writes a new runbook, or changes `runbook`. */
export function RunbookForm({ runbook, onSaved, onCancel }: { runbook?: Runbook; onSaved: (saved: Runbook) => void; onCancel: () => void }) {
  const [original] = useState(() => textOf(runbook));
  const [values, setValues] = useState(original);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isChanged = JSON.stringify(values) !== JSON.stringify(original);

  // Closing the tab would lose the text.
  useEffect(() => {
    if (!isChanged) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isChanged]);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSaved(await saveRunbook(values, runbook));
    } catch (problem) {
      setError(messageOf(problem));
      setBusy(false);
    }
  };
  const toggleRule = (type: AlertRuleType) =>
    setValues({ ...values, ruleTypes: values.ruleTypes.includes(type) ? values.ruleTypes.filter((other) => other !== type) : [...values.ruleTypes, type] });

  return (
    <form onSubmit={save} className="grid gap-x-10 gap-y-7 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="min-w-0 space-y-5">
        <label className="label">
          Title
          <input type="text" required maxLength={200} placeholder="The payment provider doesn't answer" value={values.title} onChange={(event) => setValues({ ...values, title: event.target.value })} className="field mt-1" />
        </label>
        <label className="label">
          What to do
          <textarea required maxLength={LONGEST} rows={18} placeholder={PLACEHOLDER} value={values.bodyMd} onChange={(event) => setValues({ ...values, bodyMd: event.target.value })} className="field mt-1 min-h-[280px] resize-y font-mono leading-relaxed" />
        </label>
      </div>
      <div className="min-w-0 space-y-6">
        <fieldset>
          <legend className="label">Fits these problems</legend>
          <p className="mt-0.5 text-[13px] text-muted">Choose none if it fits any.</p>
          <div className="mt-2">
            {(Object.keys(RULE_TYPES) as AlertRuleType[]).map((type) => (
              <label key={type} className="flex min-h-[34px] cursor-pointer items-center gap-3 text-sm">
                <input type="checkbox" checked={values.ruleTypes.includes(type)} onChange={() => toggleRule(type)} className="h-4 w-4 accent-[var(--accent)]" />
                {RULE_TYPES[type].label}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="label">For these services</legend>
          <p className="mb-2 mt-0.5 text-[13px] text-muted">Choose none if it is for all.</p>
          <ServicePicker chosen={values.serviceIds} onChange={(serviceIds) => setValues({ ...values, serviceIds })} most={MOST_SERVICES} />
        </fieldset>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-5 lg:col-span-2">
        <button type="submit" disabled={busy || !isChanged} aria-busy={busy} className="btn btn-primary">Save runbook</button>
        <button type="button" onClick={onCancel} disabled={busy} className="btn">Cancel</button>
        {error && <p role="alert" className="text-sm font-medium text-bad">{error}</p>}
      </div>
    </form>
  );
}
