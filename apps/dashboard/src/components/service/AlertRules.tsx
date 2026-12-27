"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { DANGER_BUTTON, Dialog, FIELD } from "@/components/Dialog";
import { ErrorNotice, Skeleton } from "@/components/ui/Notice";
import { Nothing, Section } from "@/components/ui/Section";
import { useToast } from "@/components/ui/Toast";
import { AlertRule, AlertRuleSettings, AlertRuleType, createAlertRule, deleteAlertRule, fetchAlertRules, updateAlertRule } from "@/lib/api";
import { messageOf, plural } from "@/lib/format";
import { RULE_TYPES, describeRule } from "@/lib/rules";

type OpenDialog = { kind: "add" } | { kind: "edit" | "delete" | "disable"; rule: AlertRule };

export function AlertRules({ serviceId, canEdit }: { serviceId: string; canEdit: boolean }) {
  const [rules, setRules] = useState<AlertRule[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const showToast = useToast();

  const load = useCallback(async () => {
    try {
      setRules(await fetchAlertRules(serviceId));
      setError(null);
    } catch (problem) {
      setError(messageOf(problem));
    }
  }, [serviceId]);
  useEffect(() => void load(), [load]);

  /** Runs a change, then shows the result. An error stays in the dialog. */
  const finish = async (change: Promise<void>, done: string) => {
    await change;
    setDialog(null);
    showToast(done);
    await load();
  };
  const enable = (rule: AlertRule) => finish(updateAlertRule(rule.id, { enabled: true }), "Alert rule enabled").catch((problem) => showToast(messageOf(problem), "bad"));

  return (
    <Section
      title="Alert rules"
      hint="A broken rule opens an incident and sends a message to Slack, if it is set up."
      action={
        canEdit && (
          <button type="button" onClick={() => setDialog({ kind: "add" })} className="btn btn-small">
            <Plus aria-hidden className="h-3.5 w-3.5" />
            Add rule
          </button>
        )
      }
    >
      {error && <ErrorNotice title="The alert rules didn't load." message={error} onRetry={() => void load()} />}
      {!rules && !error && <Skeleton className="h-16 w-full" />}
      {rules?.length === 0 && <Nothing>No rules yet. Without one, nobody is notified when this service fails.</Nothing>}
      {rules && rules.length > 0 && (
        <ul className="panel divide-y divide-line">
          {rules.map((rule) => (
            <li key={rule.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
              <div className="min-w-0 flex-1 basis-56">
                <p className={rule.enabled ? "font-semibold" : "font-medium text-muted"}>{describeRule(rule.type, rule.config)}</p>
                <p className="text-sm text-muted">{rule.enabled ? `Active. Resolves after ${plural(rule.recovery_count, "good check")} in a row` : "Disabled"}</p>
              </div>
              {canEdit && (
                <div className="flex items-center gap-1.5">
                  <button type="button" onClick={() => (rule.enabled ? setDialog({ kind: "disable", rule }) : void enable(rule))} className="btn btn-small">
                    {rule.enabled ? "Disable" : "Enable"}
                  </button>
                  <button type="button" title="Edit rule" onClick={() => setDialog({ kind: "edit", rule })} className="btn btn-small w-8 px-0">
                    <Pencil aria-hidden className="h-3.5 w-3.5" />
                  </button>
                  <button type="button" title="Delete rule" onClick={() => setDialog({ kind: "delete", rule })} className="btn btn-small w-8 px-0">
                    <Trash2 aria-hidden className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {dialog?.kind === "add" && <RuleDialog onClose={() => setDialog(null)} onSave={(settings) => finish(createAlertRule(serviceId, settings), "Alert rule added")} />}
      {dialog?.kind === "edit" && (
        <RuleDialog rule={dialog.rule} onClose={() => setDialog(null)} onSave={({ type, config, recoveryCount }) => finish(updateAlertRule(dialog.rule.id, { type, config, recoveryCount }), "Alert rule saved")} />
      )}
      {(dialog?.kind === "disable" || dialog?.kind === "delete") && (
        <Dialog
          title={dialog.kind === "disable" ? "Disable rule" : "Delete rule"}
          submitLabel={dialog.kind === "disable" ? "Disable" : "Delete"}
          submitClass={DANGER_BUTTON}
          onClose={() => setDialog(null)}
          onSubmit={() => (dialog.kind === "disable" ? finish(updateAlertRule(dialog.rule.id, { enabled: false }), "Alert rule disabled") : finish(deleteAlertRule(dialog.rule.id), "Alert rule deleted"))}
        >
          <p className="text-sm">
            <strong className="font-semibold">{describeRule(dialog.rule.type, dialog.rule.config)}</strong> stops alerting. If it has an open incident, that incident is resolved now. Past incidents stay.
          </p>
        </Dialog>
      )}
    </Section>
  );
}

function RuleDialog({ rule, onSave, onClose }: { rule?: AlertRule; onSave: (settings: AlertRuleSettings) => Promise<void>; onClose: () => void }) {
  const [type, setType] = useState<AlertRuleType>(rule?.type ?? "consecutive_failures");
  const [values, setValues] = useState<Record<string, number>>(rule?.config ?? {});
  const [recoveryCount, setRecoveryCount] = useState(rule?.recovery_count ?? 2);
  const { fields } = RULE_TYPES[type];
  const config = Object.fromEntries(fields.map(({ key, initial }) => [key, values[key] ?? initial]));

  const number = (label: string, value: number, onChange: (value: number) => void) => (
    <label key={label} className="label">
      {label}
      <input type="number" required value={value} onChange={(event) => onChange(event.target.valueAsNumber || 0)} className={FIELD} />
    </label>
  );
  return (
    <Dialog title={rule ? "Edit rule" : "Add rule"} submitLabel="Save rule" onClose={onClose} onSubmit={() => onSave({ type, config, enabled: true, recoveryCount })}>
      <label className="label">
        Open an incident for
        <select value={type} onChange={(event) => setType(event.target.value as AlertRuleType)} className={FIELD}>
          {Object.entries(RULE_TYPES).map(([value, { label }]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      </label>
      <div className="grid grid-cols-2 items-end gap-3">
        {fields.map(({ key, label }) => number(label, config[key], (value) => setValues({ ...values, [key]: value })))}
        {number("Good checks to resolve", recoveryCount, setRecoveryCount)}
      </div>
      <p className="rounded-md bg-sunken px-3 py-2 text-sm text-muted">{describeRule(type, config)} opens an incident.</p>
    </Dialog>
  );
}
