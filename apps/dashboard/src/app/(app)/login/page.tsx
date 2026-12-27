"use client";

import React, { useState } from "react";
import { Block } from "@/components/art/Block";
import { useAuth } from "@/context/AuthContext";
import { messageOf } from "@/lib/format";
import { useTitle } from "@/lib/hooks";

export default function LoginPage() {
  const { login } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useTitle("Sign in");

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await login(email, password);
    } catch (problem) {
      setError(messageOf(problem));
    }
    setBusy(false);
  };

  return (
    <div className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center py-12">
      <Block height={60} className="mb-7 w-20" />
      <h1 className="title">Sign in to Sentinel</h1>
      <p className="mt-1.5 text-muted">See whether your services work, and why not.</p>
      <form className="mt-8 space-y-5" onSubmit={handleSubmit}>
        <label className="label">
          Email
          <input type="email" required autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} className="field mt-1" />
        </label>
        <label className="label">
          Password
          <input type="password" required autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} className="field mt-1" />
        </label>
        {error && (
          <p role="alert" className="text-sm font-medium text-bad">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy} aria-busy={busy} className="btn btn-primary w-full">
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </div>
  );
}
