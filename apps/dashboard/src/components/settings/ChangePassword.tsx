"use client";

import React, { useState } from "react";
import { Section } from "@/components/ui/Section";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/context/AuthContext";
import { changePassword } from "@/lib/api";
import { messageOf } from "@/lib/format";

export const PASSWORD_HINT = "12 to 72 characters. A few random words work well.";

export function ChangePassword() {
  const { user } = useAuth();
  const showToast = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [isShown, setIsShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await changePassword(current, next);
      setCurrent("");
      setNext("");
      setIsShown(false);
      showToast("Password changed. Your other devices were signed out.");
    } catch (problem) {
      setError(messageOf(problem));
    }
    setBusy(false);
  };
  return (
    <Section title="Your password" hint="Changing it signs you out everywhere else.">
      <form onSubmit={save} className="panel max-w-md space-y-4 p-5">
        <input type="email" autoComplete="username" value={user?.email ?? ""} readOnly hidden />
        <label className="label">
          Current password
          <input type="password" required autoComplete="current-password" value={current} onChange={(event) => setCurrent(event.target.value)} className="field mt-1" />
        </label>
        <div>
          <label className="label">
            New password
            <input type={isShown ? "text" : "password"} required minLength={12} maxLength={72} autoComplete="new-password" aria-describedby="password-hint" value={next} onChange={(event) => setNext(event.target.value)} className="field mt-1" />
          </label>
          <p id="password-hint" className="mt-1.5 text-[13px] text-muted">{PASSWORD_HINT}</p>
        </div>
        <label className="flex w-max cursor-pointer items-center gap-2.5 text-sm">
          <input type="checkbox" checked={isShown} onChange={() => setIsShown(!isShown)} className="h-4 w-4 accent-[var(--accent)]" />
          Show the new password
        </label>
        {error && <p role="alert" className="text-sm font-medium text-bad">{error}</p>}
        <button type="submit" disabled={busy} aria-busy={busy} className="btn btn-primary">Change password</button>
      </form>
    </Section>
  );
}
