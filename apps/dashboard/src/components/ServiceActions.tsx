"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Trash2 } from "lucide-react";
import { Service, ServiceSettings, deleteService, updateService } from "@/lib/api";

const FIELD =
  "w-full px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-white text-sm focus:outline-none focus:border-blue-500";
const ICON_BUTTON = "p-2.5 rounded-xl bg-slate-900 border border-slate-800 text-slate-400";

function settingsOf(service: Service): ServiceSettings {
  return {
    name: service.name,
    url: service.url,
    checkIntervalSeconds: service.check_interval_seconds,
    expectedStatusCode: service.expected_status_code,
    timeoutMs: service.timeout_ms,
  };
}

/** Edit and delete buttons with their dialogs, for admins. */
export function ServiceActions({ service, onSaved }: { service: Service; onSaved: () => void }) {
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);
  const close = () => setDialog(null);

  return (
    <>
      <button onClick={() => setDialog("edit")} title="Edit Service" className={`${ICON_BUTTON} hover:text-white`}>
        <Pencil className="w-4 h-4" />
      </button>
      <button onClick={() => setDialog("delete")} title="Delete Service" className={`${ICON_BUTTON} hover:text-red-400`}>
        <Trash2 className="w-4 h-4" />
      </button>
      {dialog === "edit" && <EditDialog service={service} onClose={close} onSaved={onSaved} />}
      {dialog === "delete" && <DeleteDialog service={service} onClose={close} />}
    </>
  );
}

function Dialog({
  title,
  submitLabel,
  submitClass,
  disabled = false,
  onSubmit,
  onClose,
  children,
}: {
  title: string;
  submitLabel: string;
  submitClass: string;
  disabled?: boolean;
  onSubmit: () => Promise<void>;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSubmit();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The request failed");
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-md">
      <form
        role="dialog"
        aria-label={title}
        onSubmit={handleSubmit}
        className="glass-panel max-w-md w-full p-6 rounded-2xl border border-slate-700 shadow-2xl space-y-4"
      >
        <h2 className="text-xl font-bold text-white">{title}</h2>
        {children}
        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}
        <div className="flex items-center justify-end gap-3 pt-3">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl text-slate-400 hover:text-white text-sm font-semibold">
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || disabled}
            className={`px-5 py-2 rounded-xl text-white text-sm font-semibold transition disabled:opacity-50 ${submitClass}`}
          >
            {submitLabel}
          </button>
        </div>
      </form>
    </div>
  );
}

function EditDialog({ service, onClose, onSaved }: { service: Service; onClose: () => void; onSaved: () => void }) {
  // Kept from when the dialog opened, because live updates replace `service` while someone types.
  const [original] = useState(() => settingsOf(service));
  const [values, setValues] = useState(original);

  const save = async () => {
    // Only what changed, so an untouched value from before the current limits doesn't block the rest.
    const change = Object.fromEntries(
      Object.entries(values).filter(([key, value]) => value !== original[key as keyof ServiceSettings])
    );
    if (Object.keys(change).length > 0) {
      await updateService(service.id, change);
      onSaved();
    }
    onClose();
  };

  const field = (label: string, key: keyof ServiceSettings, type: "text" | "url" | "number") => (
    <label className="block text-xs font-semibold text-slate-300 space-y-1">
      <span>{label}</span>
      <input
        type={type}
        required
        value={values[key]}
        onChange={(event) =>
          setValues({ ...values, [key]: type === "number" ? event.target.valueAsNumber || 0 : event.target.value })
        }
        className={FIELD}
      />
    </label>
  );

  return (
    <Dialog title="Edit Service" submitLabel="Save Changes" submitClass="bg-blue-600 hover:bg-blue-500" onSubmit={save} onClose={onClose}>
      {field("Service Name", "name", "text")}
      {field("Endpoint URL", "url", "url")}
      <div className="grid grid-cols-3 gap-3">
        {field("Interval (Sec)", "checkIntervalSeconds", "number")}
        {field("Expected Code", "expectedStatusCode", "number")}
        {field("Timeout (ms)", "timeoutMs", "number")}
      </div>
    </Dialog>
  );
}

function DeleteDialog({ service, onClose }: { service: Service; onClose: () => void }) {
  const [typedName, setTypedName] = useState("");
  const router = useRouter();

  const remove = async () => {
    await deleteService(service.id);
    router.push("/");
  };

  return (
    <Dialog
      title="Delete Service"
      submitLabel="Delete Forever"
      submitClass="bg-red-600 hover:bg-red-500"
      disabled={typedName !== service.name}
      onSubmit={remove}
      onClose={onClose}
    >
      <p className="text-sm text-slate-300">
        This deletes the service with all its checks, errors, alert rules and incidents. Its API key stops working. It can&apos;t be
        undone.
      </p>
      <label className="block text-xs font-semibold text-slate-300 space-y-1">
        <span>
          Type <strong className="text-white">{service.name}</strong> to confirm
        </span>
        <input type="text" autoComplete="off" value={typedName} onChange={(event) => setTypedName(event.target.value)} className={FIELD} />
      </label>
    </Dialog>
  );
}
