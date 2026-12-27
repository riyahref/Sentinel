"use client";

import React, { useSyncExternalStore } from "react";
import { formatAgo, formatDuration, formatExact } from "@/lib/format";

/** One clock for every time on the page, so a hundred of them need one timer. */
const STEP_MS = 5000;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

function subscribe(listener: () => void) {
  listeners.add(listener);
  timer ??= setInterval(() => listeners.forEach((tell) => tell()), STEP_MS);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

/** Renders again only when the text changes. */
const useClockText = (text: () => string) => useSyncExternalStore(subscribe, text, () => "");

export function TimeAgo({ at }: { at: string }) {
  const text = useClockText(() => formatAgo(at, Date.now()));
  return (
    <time dateTime={at} title={formatExact(at)}>
      {text}
    </time>
  );
}

/** How long something took, or how long it has been going on. */
export function Duration({ from, to }: { from: string; to?: string | null }) {
  const text = useClockText(() => formatDuration((to ? Date.parse(to) : Date.now()) - Date.parse(from)));
  return <>{text}</>;
}
