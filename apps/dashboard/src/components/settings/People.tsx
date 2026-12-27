"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { DANGER_BUTTON, Dialog, FIELD } from "@/components/Dialog";
import { ErrorNotice, Skeleton } from "@/components/ui/Notice";
import { Section } from "@/components/ui/Section";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/context/AuthContext";
import { Account, createAccount, fetchAccounts, updateAccount } from "@/lib/api";
import { formatMoment, messageOf } from "@/lib/format";
import { PASSWORD_HINT } from "./ChangePassword";

const ROLES: Array<{ value: Account["role"]; label: string }> = [
  { value: "viewer", label: "Viewer: can look at everything, except keys and people" },
  { value: "admin", label: "Admin: can also change everything" },
];

/** For admins. */
export function People() {
  const { user } = useAuth();
  const showToast = useToast();
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [disabling, setDisabling] = useState<Account | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setAccounts(await fetchAccounts());
      setError(null);
    } catch (problem) {
      setError(messageOf(problem));
    }
  }, []);
  useEffect(() => void load(), [load]);

  const change = async (account: Account, update: Parameters<typeof updateAccount>[1], done: string) => {
    const saved = await updateAccount(account.id, update);
    setAccounts((current) => current && current.map((other) => (other.id === saved.id ? saved : other)));
    showToast(done);
  };
  const changeNow = async (account: Account, update: Parameters<typeof updateAccount>[1], done: string) => {
    setBusyId(account.id);
    await change(account, update, done).catch((problem) => showToast(messageOf(problem), "bad"));
    setBusyId(null);
  };

  return (
    <Section
      title="People"
      hint="Everyone who can sign in to this Sentinel."
      action={
        <button type="button" onClick={() => setIsAdding(true)} className="btn btn-small">
          <Plus aria-hidden className="h-3.5 w-3.5" />
          Add person
        </button>
      }
    >
      {error && <ErrorNotice title="The people didn't load." message={error} onRetry={() => void load()} />}
      {!accounts && !error && <Skeleton className="h-32 w-full" />}
      {accounts && (
        <ul className="panel divide-y divide-line">
          {accounts.map((account) => {
            const isSelf = account.id === user?.id;
            return (
              <li key={account.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                <div className="min-w-0 flex-1 basis-52">
                  <p className={`truncate ${account.disabled_at ? "text-muted" : "font-semibold"}`} title={account.email}>{account.email}</p>
                  <p className="text-sm text-muted">
                    {isSelf && "You. "}
                    {account.disabled_at ? `Disabled ${formatMoment(account.disabled_at)}` : `Added ${formatMoment(account.created_at)}`}
                  </p>
                </div>
                {isSelf ? (
                  <span className="text-sm capitalize text-muted">{account.role}</span>
                ) : (
                  <div className="flex items-center gap-2">
                    {!account.disabled_at && (
                      <select
                        aria-label={`Role of ${account.email}`}
                        value={account.role}
                        disabled={busyId === account.id}
                        onChange={(event) => void changeNow(account, { role: event.target.value as Account["role"] }, `${account.email} is now ${event.target.value === "admin" ? "an admin" : "a viewer"}`)}
                        className="field w-auto py-1"
                      >
                        <option value="viewer">Viewer</option>
                        <option value="admin">Admin</option>
                      </select>
                    )}
                    <button
                      type="button"
                      disabled={busyId === account.id}
                      onClick={() => (account.disabled_at ? void changeNow(account, { disabled: false }, `${account.email} can sign in again`) : setDisabling(account))}
                      className="btn btn-small"
                    >
                      {account.disabled_at ? "Enable" : "Disable"}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {isAdding && (
        <AddDialog
          onClose={() => setIsAdding(false)}
          onAdded={(email) => {
            setIsAdding(false);
            showToast(`${email} added. Give them the password yourself.`);
            void load();
          }}
        />
      )}
      {disabling && (
        <Dialog
          title="Disable account"
          submitLabel="Disable"
          submitClass={DANGER_BUTTON}
          onClose={() => setDisabling(null)}
          onSubmit={async () => {
            await change(disabling, { disabled: true }, `${disabling.email} can't sign in any more`);
            setDisabling(null);
          }}
        >
          <p className="break-words text-sm"><strong className="font-semibold">{disabling.email}</strong> is signed out and can&apos;t sign in until you enable the account again.</p>
        </Dialog>
      )}
    </Section>
  );
}

function AddDialog({ onClose, onAdded }: { onClose: () => void; onAdded: (email: string) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Account["role"]>("viewer");
  const add = async () => {
    const account = await createAccount({ email, password, role });
    onAdded(account.email);
  };
  return (
    <Dialog title="Add person" submitLabel="Add" onSubmit={add} onClose={onClose}>
      <label className="label">
        Email
        <input type="email" required autoComplete="off" value={email} onChange={(event) => setEmail(event.target.value)} className={FIELD} />
      </label>
      <div>
        <label className="label">
          First password
          {/* As text, because an admin has to pass it on. */}
          <input type="text" required minLength={12} maxLength={72} autoComplete="off" spellCheck={false} aria-describedby="first-password-hint" value={password} onChange={(event) => setPassword(event.target.value)} className={`${FIELD} font-mono`} />
        </label>
        <p id="first-password-hint" className="mt-1.5 text-[13px] text-muted">{PASSWORD_HINT} They can change it in Settings.</p>
      </div>
      <label className="label">
        Role
        <select value={role} onChange={(event) => setRole(event.target.value as Account["role"])} className={FIELD}>
          {ROLES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
    </Dialog>
  );
}
