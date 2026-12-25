"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Trash2 } from "lucide-react";
import { Service, ServiceSettings, deleteService, updateService } from "@/lib/api";
import { Dialog, FIELD, ICON_BUTTON } from "./Dialog";

function settingsOf(service: Service): ServiceSettings {
  return {
    name: service.name,
    url: service.url,
    checkIntervalSeconds: service.check_interval_seconds,
    expectedStatusCode: service.expected_status_code,
    timeoutMs: service.timeout_ms,
    aiEnabled: service.ai_enabled,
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

  const field = (label: string, key: Exclude<keyof ServiceSettings, "aiEnabled">, type: "text" | "url" | "number") => (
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
      <label className="flex items-start gap-2 text-xs text-slate-300">
        <input
          type="checkbox"
          checked={values.aiEnabled}
          onChange={(event) => setValues({ ...values, aiEnabled: event.target.checked })}
          className="mt-0.5"
        />
        <span>
          <strong className="text-white">AI investigations.</strong> Sends redacted errors, deploy summaries, check results and
          runbooks of this service to Groq when an incident opens, and the same of the services it depends on. Only works when the
          server has AI switched on.
        </span>
      </label>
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
        This deletes the service with all its checks, errors, alert rules and incidents. Its API keys stop working. It can&apos;t be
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
