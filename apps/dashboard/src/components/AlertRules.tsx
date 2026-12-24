"use client";

import React, { useCallback, useEffect, useState } from "react";
import { BellRing, Pencil, Plus, Trash2 } from "lucide-react";
import {
  AlertRule,
  AlertRuleSettings,
  AlertRuleType,
  createAlertRule,
  deleteAlertRule,
  fetchAlertRules,
  updateAlertRule,
} from "@/lib/api";
import { RULE_TYPES, describeRule } from "@/lib/rules";
import { DANGER_BUTTON, Dialog, FIELD, SAVE_BUTTON } from "./Dialog";

type OpenDialog = { kind: "add" } | { kind: "edit" | "delete" | "disable"; rule: AlertRule };

export function AlertRules({ serviceId, canEdit }: { serviceId: string; canEdit: boolean }) {
  const [rules, setRules] = useState<AlertRule[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);

  const load = useCallback(async () => {
    try {
      setRules(await fetchAlertRules(serviceId));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load the alert rules");
    }
  }, [serviceId]);
  useEffect(() => void load(), [load]);

  /** Runs a change, then shows the result. An error stays in the dialog. */
  const finish = (change: () => Promise<void>) => async () => {
    await change();
    setDialog(null);
    await load();
  };
  const enable = async (rule: AlertRule) => {
    try {
      await updateAlertRule(rule.id, { enabled: true });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to enable the alert rule");
    }
  };

  return (
    <section aria-label="Alert Rules" className="glass-panel p-6 rounded-2xl space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-bold text-white flex items-center gap-2">
          <BellRing className="w-5 h-5 text-amber-400" />
          Alert Rules
        </h3>
        {canEdit && (
          <button
            onClick={() => setDialog({ kind: "add" })}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Rule
          </button>
        )}
      </div>

      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
      {rules?.length === 0 && (
        <p className="p-6 text-center text-slate-400 text-xs">No rules yet. Without one, nobody is notified when this service fails.</p>
      )}
      <ul className="space-y-2">
        {rules?.map((rule) => (
          <li key={rule.id} className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900/60 border border-slate-800 text-xs">
            <div className={rule.enabled ? "text-slate-200" : "text-slate-500"}>
              <div className="font-semibold">{describeRule(rule.type, rule.config)}</div>
              <div className="text-slate-400">
                {rule.enabled ? "Active" : "Disabled"} · resolves after {rule.recovery_count} healthy{" "}
                {rule.recovery_count === 1 ? "evaluation" : "evaluations"}
              </div>
            </div>
            {canEdit && (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  onClick={() => (rule.enabled ? setDialog({ kind: "disable", rule }) : void enable(rule))}
                  className="px-2 py-1 rounded-lg text-slate-300 hover:text-white font-semibold"
                >
                  {rule.enabled ? "Disable" : "Enable"}
                </button>
                <button title="Edit Rule" onClick={() => setDialog({ kind: "edit", rule })} className="p-1.5 text-slate-400 hover:text-white">
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button title="Delete Rule" onClick={() => setDialog({ kind: "delete", rule })} className="p-1.5 text-slate-400 hover:text-red-400">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>

      {dialog?.kind === "add" && (
        <RuleDialog onClose={() => setDialog(null)} onSave={(settings) => finish(() => createAlertRule(serviceId, settings))()} />
      )}
      {dialog?.kind === "edit" && (
        <RuleDialog
          rule={dialog.rule}
          onClose={() => setDialog(null)}
          onSave={({ type, config, recoveryCount }) => finish(() => updateAlertRule(dialog.rule.id, { type, config, recoveryCount }))()}
        />
      )}
      {(dialog?.kind === "disable" || dialog?.kind === "delete") && (
        <Dialog
          title={dialog.kind === "disable" ? "Disable Rule" : "Delete Rule"}
          submitLabel={dialog.kind === "disable" ? "Disable" : "Delete"}
          submitClass={DANGER_BUTTON}
          onClose={() => setDialog(null)}
          onSubmit={finish(() =>
            dialog.kind === "disable" ? updateAlertRule(dialog.rule.id, { enabled: false }) : deleteAlertRule(dialog.rule.id)
          )}
        >
          <p className="text-sm text-slate-300">
            <strong className="text-white">{describeRule(dialog.rule.type, dialog.rule.config)}</strong> stops alerting. If it has an open
            incident, that incident is resolved now. Past incidents stay.
          </p>
        </Dialog>
      )}
    </section>
  );
}

function RuleDialog({
  rule,
  onSave,
  onClose,
}: {
  rule?: AlertRule;
  onSave: (settings: AlertRuleSettings) => Promise<void>;
  onClose: () => void;
}) {
  const [type, setType] = useState<AlertRuleType>(rule?.type ?? "consecutive_failures");
  const [values, setValues] = useState<Record<string, number>>(rule?.config ?? {});
  const [recoveryCount, setRecoveryCount] = useState(rule?.recovery_count ?? 2);
  const { fields } = RULE_TYPES[type];
  const config = Object.fromEntries(fields.map(({ key, initial }) => [key, values[key] ?? initial]));

  const number = (label: string, value: number, onChange: (value: number) => void) => (
    <label key={label} className="block text-xs font-semibold text-slate-300 space-y-1">
      <span>{label}</span>
      <input type="number" required value={value} onChange={(event) => onChange(event.target.valueAsNumber || 0)} className={FIELD} />
    </label>
  );

  return (
    <Dialog
      title={rule ? "Edit Rule" : "Add Rule"}
      submitLabel="Save Rule"
      submitClass={SAVE_BUTTON}
      onClose={onClose}
      onSubmit={() => onSave({ type, config, enabled: true, recoveryCount })}
    >
      <label className="block text-xs font-semibold text-slate-300 space-y-1">
        <span>Condition</span>
        <select value={type} onChange={(event) => setType(event.target.value as AlertRuleType)} className={FIELD}>
          {Object.entries(RULE_TYPES).map(([value, { label }]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-3">
        {fields.map(({ key, label }) => number(label, config[key], (value) => setValues({ ...values, [key]: value })))}
        {number("Healthy evaluations to resolve", recoveryCount, setRecoveryCount)}
      </div>
    </Dialog>
  );
}
