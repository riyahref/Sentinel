"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { DANGER_BUTTON, Dialog, FIELD } from "@/components/Dialog";
import { CopyButton } from "@/components/ui/CopyButton";
import { ErrorNotice, Skeleton } from "@/components/ui/Notice";
import { Nothing, Section } from "@/components/ui/Section";
import { useToast } from "@/components/ui/Toast";
import { ApiKey, ApiKeyScope, createApiKey, fetchApiKeys, revokeApiKey } from "@/lib/api";
import { formatMoment, messageOf } from "@/lib/format";

const SCOPES: Array<{ value: ApiKeyScope; label: string }> = [
  { value: "errors:write", label: "Report errors" },
  { value: "deploys:write", label: "Report deploys" },
];
const describeScopes = (scopes: string[]) => scopes.map((scope) => SCOPES.find(({ value }) => value === scope)?.label ?? scope).join(", ");

function describeUse({ revoked_at: revoked, last_used_at: used }: ApiKey): string {
  if (revoked) return `Revoked ${formatMoment(revoked)}`;
  return used ? `Last used ${formatMoment(used)}` : "Never used";
}

/** For admins. A key is shown once, right after it was created. */
export function ApiKeys({ serviceId }: { serviceId: string }) {
  const [keys, setKeys] = useState<ApiKey[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [scope, setScope] = useState<ApiKeyScope>("errors:write");
  const [creating, setCreating] = useState(false);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const showToast = useToast();

  const load = useCallback(async () => {
    try {
      setKeys(await fetchApiKeys(serviceId));
      setError(null);
    } catch (problem) {
      setError(messageOf(problem));
    }
  }, [serviceId]);
  useEffect(() => void load(), [load]);

  const create = async () => {
    setNewKey(await createApiKey(serviceId, name, [scope]));
    setCreating(false);
    setName("");
    await load();
  };
  const revoke = async () => {
    await revokeApiKey(revoking!.id);
    setRevoking(null);
    showToast("Key revoked");
    await load();
  };

  return (
    <Section
      title="API keys"
      hint="Your application and your deploy script send their reports with a key."
      action={
        <button type="button" onClick={() => setCreating(true)} className="btn btn-small">
          <Plus aria-hidden className="h-3.5 w-3.5" />
          Create key
        </button>
      }
    >
      {error && <ErrorNotice title="The API keys didn't load." message={error} onRetry={() => void load()} />}
      {newKey && (
        <div className="animate-rise rounded-lg border border-edge bg-sunken p-4">
          <p className="text-sm font-semibold">Copy this key now. It is not shown again.</p>
          <div className="mt-2 flex flex-wrap items-start gap-3">
            <code data-testid="new-api-key" className="min-w-0 flex-1 basis-60 select-all break-all font-mono text-[13px]">{newKey}</code>
            <CopyButton text={newKey} />
            <button type="button" onClick={() => setNewKey(null)} className="btn btn-small">Done</button>
          </div>
        </div>
      )}
      {!keys && !error && <Skeleton className="h-16 w-full" />}
      {keys?.length === 0 && <Nothing>No key yet.</Nothing>}
      {keys && keys.length > 0 && (
        <ul className="panel divide-y divide-line">
          {keys.map((key) => (
            <li key={key.id} className="flex items-center justify-between gap-4 px-4 py-3">
              <div className="min-w-0">
                <p className={`break-words ${key.revoked_at ? "text-muted line-through" : "font-semibold"}`}>{key.name}</p>
                <p className="text-sm text-muted">{describeScopes(key.scopes)}. {describeUse(key)}</p>
              </div>
              {!key.revoked_at && <button type="button" onClick={() => setRevoking(key)} className="btn btn-small">Revoke</button>}
            </li>
          ))}
        </ul>
      )}

      {creating && (
        <Dialog title="Create API key" submitLabel="Create" onSubmit={create} onClose={() => setCreating(false)}>
          <label className="label">
            Name
            <input type="text" required maxLength={100} placeholder="Production server" value={name} onChange={(event) => setName(event.target.value)} className={FIELD} />
          </label>
          <label className="label">
            It may
            <select value={scope} onChange={(event) => setScope(event.target.value as ApiKeyScope)} className={FIELD}>
              {SCOPES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <p className="text-sm text-muted">Only for this service, and nothing else. Existing keys keep working.</p>
        </Dialog>
      )}
      {revoking && (
        <Dialog title="Revoke API key" submitLabel="Revoke" submitClass={DANGER_BUTTON} onSubmit={revoke} onClose={() => setRevoking(null)}>
          <p className="text-sm">
            Everything that still uses <strong className="font-semibold">{revoking.name}</strong> stops reporting at once. It can&apos;t be undone.
          </p>
        </Dialog>
      )}
    </Section>
  );
}
