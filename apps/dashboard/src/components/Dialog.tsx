"use client";

import React, { useState } from "react";
import { createPortal } from "react-dom";

export const FIELD =
  "w-full px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-white text-sm focus:outline-none focus:border-blue-500";
export const ICON_BUTTON = "p-2.5 rounded-xl bg-slate-900 border border-slate-800 text-slate-400";
export const SAVE_BUTTON = "bg-blue-600 hover:bg-blue-500";
export const DANGER_BUTTON = "bg-red-600 hover:bg-red-500";

/** A form over the page. An error from `onSubmit` is shown in it. */
export function Dialog({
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

  // On the body: a panel with a backdrop filter would otherwise keep the dialog inside itself.
  return createPortal(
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
    </div>,
    document.body
  );
}
