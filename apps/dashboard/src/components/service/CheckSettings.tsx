"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { DANGER_BUTTON, Dialog, FIELD } from "@/components/Dialog";
import { Section } from "@/components/ui/Section";
import { useToast } from "@/components/ui/Toast";
import { Service, ServiceSettings, deleteService, updateService } from "@/lib/api";
import { formatMs, messageOf } from "@/lib/format";

function settingsOf(service: Service): Omit<ServiceSettings, "aiEnabled"> {
  return { name: service.name, url: service.url, checkIntervalSeconds: service.check_interval_seconds, expectedStatusCode: service.expected_status_code, timeoutMs: service.timeout_ms };
}

const Fact = ({ name, className = "", children }: { name: string; className?: string; children: React.ReactNode }) => (
  <div className={`min-w-0 ${className}`}>
    <dt className="text-[13px] text-muted">{name}</dt>
    <dd className="mt-0.5 break-words font-medium">{children}</dd>
  </div>
);

export function CheckSettings({ service, canEdit, onSaved }: { service: Service; canEdit: boolean; onSaved: () => void }) {
  const [isEditing, setIsEditing] = useState(false);
  return (
    <Section title="Check" action={canEdit && <button type="button" onClick={() => setIsEditing(true)} className="btn btn-small">Edit service</button>}>
      <dl className="panel grid gap-x-6 gap-y-4 p-4 sm:grid-cols-3">
        <Fact name="Address" className="sm:col-span-3">{service.url}</Fact>
        <Fact name="Checked every">{service.check_interval_seconds} seconds</Fact>
        <Fact name="Expected answer">HTTP {service.expected_status_code}</Fact>
        <Fact name="Fails after">{formatMs(service.timeout_ms)} without an answer</Fact>
      </dl>
      {isEditing && <EditDialog service={service} onClose={() => setIsEditing(false)} onSaved={onSaved} />}
    </Section>
  );
}

function EditDialog({ service, onClose, onSaved }: { service: Service; onClose: () => void; onSaved: () => void }) {
  // Kept from when the dialog opened, because live updates replace `service` while someone types.
  const [original] = useState(() => settingsOf(service));
  const [values, setValues] = useState(original);
  const showToast = useToast();

  const save = async () => {
    // Only what changed, so an untouched value from before the current limits doesn't block the rest.
    const change = Object.fromEntries(Object.entries(values).filter(([key, value]) => value !== original[key as keyof typeof original]));
    if (Object.keys(change).length > 0) {
      await updateService(service.id, change);
      showToast("Service saved");
      onSaved();
    }
    onClose();
  };
  const field = (label: string, key: keyof typeof original, type: "text" | "url" | "number") => (
    <label className="label">
      {label}
      <input
        type={type}
        required
        value={values[key]}
        onChange={(event) => setValues({ ...values, [key]: type === "number" ? event.target.valueAsNumber || 0 : event.target.value })}
        className={FIELD}
      />
    </label>
  );
  return (
    <Dialog title="Edit service" submitLabel="Save changes" onSubmit={save} onClose={onClose}>
      {field("Name", "name", "text")}
      {field("URL to check", "url", "url")}
      <div className="grid grid-cols-2 gap-3">
        {field("Check every (seconds)", "checkIntervalSeconds", "number")}
        {field("Expected HTTP status", "expectedStatusCode", "number")}
      </div>
      {field("Timeout (ms)", "timeoutMs", "number")}
    </Dialog>
  );
}

/** Off unless an admin allows it, because it sends data to another company. */
export function AiSettings({ service, canEdit, onSaved }: { service: Service; canEdit: boolean; onSaved: () => void }) {
  const [busy, setBusy] = useState(false);
  const showToast = useToast();
  const change = async () => {
    setBusy(true);
    try {
      await updateService(service.id, { aiEnabled: !service.ai_enabled });
      showToast(service.ai_enabled ? "AI investigations switched off" : "AI investigations switched on");
      onSaved();
    } catch (problem) {
      showToast(messageOf(problem), "bad");
    }
    setBusy(false);
  };
  return (
    <Section title="AI investigations">
      <label className="panel flex cursor-pointer items-start gap-4 p-4">
        <input type="checkbox" role="switch" checked={service.ai_enabled} disabled={!canEdit || busy} onChange={() => void change()} className="switch mt-0.5" />
        <span className="text-sm">
          <span className="font-semibold">Let AI look into incidents of this service</span> <span className="tag ml-1">Experimental</span>
          <span className="mt-1 block max-w-[68ch] text-muted">
            Sends errors, deploy summaries, check results and runbooks of this service, and of the services it depends on, to Groq when an incident opens. Known patterns of secrets are removed first. It only works when AI is switched on for the whole server.
          </span>
        </span>
      </label>
    </Section>
  );
}

export function DeleteService({ service }: { service: Service }) {
  const [isAsking, setIsAsking] = useState(false);
  const [typedName, setTypedName] = useState("");
  const router = useRouter();
  const showToast = useToast();
  const remove = async () => {
    await deleteService(service.id);
    showToast(`${service.name} deleted`);
    router.push("/overview");
  };
  return (
    <Section title="Delete">
      <div className="panel flex flex-wrap items-center justify-between gap-4 p-4">
        <p className="min-w-0 flex-1 basis-64 text-sm text-muted">Removes the service with all its checks, errors, alert rules and incidents.</p>
        <button type="button" onClick={() => setIsAsking(true)} className="btn text-bad">Delete service</button>
      </div>
      {isAsking && (
        <Dialog title="Delete service" submitLabel="Delete forever" submitClass={DANGER_BUTTON} disabled={typedName !== service.name} onSubmit={remove} onClose={() => setIsAsking(false)}>
          <p className="text-sm">This deletes the service with all its checks, errors, alert rules and incidents. Its API keys stop working. It can&apos;t be undone.</p>
          <label className="label">
            Type “{service.name}” to confirm
            <input type="text" autoComplete="off" value={typedName} onChange={(event) => setTypedName(event.target.value)} className={FIELD} />
          </label>
        </Dialog>
      )}
    </Section>
  );
}
