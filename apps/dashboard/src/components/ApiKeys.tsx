"use client";

import React, { useCallback, useEffect, useState } from "react";
import { KeyRound, Plus } from "lucide-react";
import { ApiKey, createApiKey, fetchApiKeys, revokeApiKey } from "@/lib/api";
import { DANGER_BUTTON, Dialog, FIELD, SAVE_BUTTON } from "./Dialog";

/** For admins. A key is shown once, right after it was created. */
export function ApiKeys({ serviceId }: { serviceId: string }) {
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);

  const load = useCallback(async () => {
    try {
      setKeys(await fetchApiKeys(serviceId));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load the API keys");
    }
  }, [serviceId]);
  useEffect(() => void load(), [load]);

  const create = async () => {
    setNewKey(await createApiKey(serviceId, name));
    setCreating(false);
    setName("");
    await load();
  };
  const revoke = async () => {
    await revokeApiKey(revoking!.id);
    setRevoking(null);
    await load();
  };

  return (
    <section aria-label="API Keys" className="panel p-6 rounded-lg space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-bold text-ink flex items-center gap-2">
          <KeyRound className="w-5 h-5 text-ok" />
          API Keys
        </h3>
        <button
          onClick={() => setCreating(true)}
          className="btn btn-small btn-primary"
        >
          <Plus className="w-3.5 h-3.5" />
          Create Key
        </button>
      </div>

      {error && (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      )}
      {newKey && (
        <div className="p-3 rounded-lg bg-sunken border border-line text-xs space-y-2">
          <p className="text-ok">Copy this key now. It will not be shown again:</p>
          <code data-testid="new-api-key" className="block text-warn break-all select-all">
            {newKey}
          </code>
          <button onClick={() => setNewKey(null)} className="font-semibold text-ink hover:text-ink">
            I have copied it
          </button>
        </div>
      )}
      <ul className="space-y-2">
        {keys.map((key) => (
          <li key={key.id} className="flex items-center justify-between gap-3 p-3 rounded-lg bg-sunken border border-line text-xs">
            <div className={key.revoked_at ? "text-muted" : "text-ink"}>
              <div className="font-semibold">{key.name}</div>
              <div className="text-muted">
                {key.revoked_at
                  ? `Revoked ${new Date(key.revoked_at).toLocaleString()}`
                  : key.last_used_at
                    ? `Last used ${new Date(key.last_used_at).toLocaleString()}`
                    : "Never used"}
              </div>
            </div>
            {!key.revoked_at && (
              <button onClick={() => setRevoking(key)} className="px-2 py-1 rounded-lg text-bad text-bad font-semibold">
                Revoke
              </button>
            )}
          </li>
        ))}
      </ul>

      {creating && (
        <Dialog title="Create API Key" submitLabel="Create" submitClass={SAVE_BUTTON} onSubmit={create} onClose={() => setCreating(false)}>
          <label className="block text-xs font-semibold text-ink space-y-1">
            <span>Name</span>
            <input type="text" required maxLength={100} value={name} onChange={(event) => setName(event.target.value)} className={FIELD} />
          </label>
          <p className="text-xs text-muted">It can report errors for this service and nothing else. Existing keys keep working.</p>
        </Dialog>
      )}
      {revoking && (
        <Dialog title="Revoke API Key" submitLabel="Revoke" submitClass={DANGER_BUTTON} onSubmit={revoke} onClose={() => setRevoking(null)}>
          <p className="text-sm text-ink">
            Everything that still uses <strong className="text-ink">{revoking.name}</strong> stops reporting errors at once. It
            can&apos;t be undone.
          </p>
        </Dialog>
      )}
    </section>
  );
}
