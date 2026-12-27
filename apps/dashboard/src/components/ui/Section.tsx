import React from "react";

/** A titled part of a screen. The title is also its name for screen readers and tests. */
export function Section({ title, hint, action, children }: { title: string; hint?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-label={title}>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h2 className="text-lg font-medium">{title}</h2>
          {hint && <p className="mt-0.5 max-w-[62ch] text-sm text-muted">{hint}</p>}
        </div>
        {action}
      </div>
      <div className="mt-3 space-y-3">{children}</div>
    </section>
  );
}

/** In place of a list that has nothing in it yet. */
export const Nothing = ({ children }: { children: React.ReactNode }) => (
  <p className="animate-appear rounded-lg border border-dashed border-line px-4 py-6 text-sm text-muted">{children}</p>
);
