"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { Check, TriangleAlert } from "lucide-react";

type Tone = "ok" | "bad";
type ShowToast = (text: string, tone?: Tone) => void;

const ToastContext = createContext<ShowToast>(() => {});
export const useToast = () => useContext(ToastContext);

/** Long enough to read. Problems stay longer. */
const SHOWN_MS: Record<Tone, number> = { ok: 4000, bad: 9000 };

/** A short confirmation at the edge of the screen. One at a time: only the latest matters. */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toast, setToast] = useState<{ id: number; text: string; tone: Tone } | null>(null);
  const showToast = useCallback<ShowToast>((text, tone = "ok") => setToast((last) => ({ id: (last?.id ?? 0) + 1, text, tone })), []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), SHOWN_MS[toast.tone]);
    return () => clearTimeout(timer);
  }, [toast]);

  return (
    <ToastContext.Provider value={showToast}>
      {children}
      <div role="status" className="pointer-events-none fixed inset-x-4 bottom-4 z-40 flex justify-center">
        {toast && (
          <p key={toast.id} className="animate-rise flex items-center gap-2 rounded-md bg-ink px-4 py-2.5 text-sm font-medium text-canvas shadow-lg">
            {toast.tone === "ok" ? <Check aria-hidden className="h-4 w-4 shrink-0" /> : <TriangleAlert aria-hidden className="h-4 w-4 shrink-0" />}
            {toast.text}
          </p>
        )}
      </div>
    </ToastContext.Provider>
  );
}
