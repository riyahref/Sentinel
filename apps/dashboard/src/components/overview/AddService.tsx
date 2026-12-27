"use client";

import React, { useState } from "react";
import { Dialog, FIELD, Modal } from "@/components/Dialog";
import { CopyButton } from "@/components/ui/CopyButton";
import { createService } from "@/lib/api";

/** Asks for the address, then shows the new key, which is never shown again. */
export function AddService({ onClose, onAdded }: { onClose: () => void; onAdded: (name: string) => void }) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [interval, setInterval] = useState("30");
  const [statusCode, setStatusCode] = useState("200");
  const [apiKey, setApiKey] = useState<string | null>(null);

  const save = async () => {
    const created = await createService({ name, url, checkIntervalSeconds: Number(interval), expectedStatusCode: Number(statusCode) });
    onAdded(created.name);
    if (created.apiKey) setApiKey(created.apiKey);
    else onClose();
  };

  if (apiKey) {
    return (
      <Modal title="Service added" onClose={onClose}>
        <div className="space-y-4 p-5 sm:p-6">
          <h2 className="text-lg font-medium">{name} is being checked</h2>
          <p className="text-sm text-muted">
            This is its API key, for reporting errors from your application. Save it now: it is not shown again. You don&apos;t need it for the checks.
          </p>
          <div className="flex items-start gap-3 rounded-md border border-line bg-sunken p-3">
            <code data-testid="new-service-key" className="min-w-0 flex-1 select-all break-all font-mono text-[13px]">{apiKey}</code>
            <CopyButton text={apiKey} />
          </div>
          <p className="text-sm">
            <strong className="font-semibold">Next:</strong> open the service and add an alert rule. Without one, Sentinel shows problems but doesn&apos;t tell you about them.
          </p>
          <div className="flex justify-end">
            <button type="button" onClick={onClose} className="btn btn-primary">
              Done
            </button>
          </div>
        </div>
      </Modal>
    );
  }
  return (
    <Dialog title="Add service" submitLabel="Add service" onSubmit={save} onClose={onClose}>
      <label className="label">
        Name
        <input type="text" required maxLength={100} placeholder="Payments API" value={name} onChange={(event) => setName(event.target.value)} className={FIELD} />
      </label>
      <label className="label">
        URL to check
        <input type="url" required placeholder="https://api.example.com/health" value={url} onChange={(event) => setUrl(event.target.value)} className={FIELD} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="label">
          Check every (seconds)
          <input type="number" required min={5} max={86400} value={interval} onChange={(event) => setInterval(event.target.value)} className={FIELD} />
        </label>
        <label className="label">
          Expected HTTP status
          <input type="number" required min={100} max={599} value={statusCode} onChange={(event) => setStatusCode(event.target.value)} className={FIELD} />
        </label>
      </div>
    </Dialog>
  );
}
