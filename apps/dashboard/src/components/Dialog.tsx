"use client";

import React, { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { messageOf } from "@/lib/format";

export const FIELD = "field mt-1";
export const ICON_BUTTON = "btn btn-icon";
export const SAVE_BUTTON = "btn-primary";
export const DANGER_BUTTON = "btn-danger";

/**
 * The browser's own modal dialog: it keeps the focus inside and the page behind it out of reach. The focus goes back
 * to where it was. Escape closes it.
 */
export function Modal({
  title,
  onClose,
  className = "max-w-md",
  children,
}: {
  title: string;
  onClose: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const before = document.activeElement;
    const dialog = ref.current;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);

  return createPortal(
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className={`animate-rise m-auto max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] overflow-y-auto rounded-lg border border-line bg-surface p-0 text-ink shadow-2xl ${className}`}
    >
      {children}
    </dialog>,
    document.body
  );
}

/** A form over the page. An error from `onSubmit` is shown in it. */
export function Dialog({
  title,
  submitLabel,
  submitClass = SAVE_BUTTON,
  disabled = false,
  onSubmit,
  onClose,
  children,
}: {
  title: string;
  submitLabel: string;
  submitClass?: string;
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
      setError(messageOf(err));
      setBusy(false);
    }
  };

  return (
    <Modal title={title} onClose={() => !busy && onClose()}>
      <form onSubmit={handleSubmit} className="space-y-4 p-5 sm:p-6">
        <h2 className="text-lg font-semibold">{title}</h2>
        {children}
        {error && (
          <p role="alert" className="text-sm font-medium text-bad">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} disabled={busy} className="btn">
            Cancel
          </button>
          <button type="submit" disabled={busy || disabled} aria-busy={busy} className={`btn ${submitClass}`}>
            {submitLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}
