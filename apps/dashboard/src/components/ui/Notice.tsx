import React from "react";
import { Block } from "@/components/art/Block";
import { RotateCw, TriangleAlert } from "lucide-react";

/** Something didn't load. Says what, and offers to try again. */
export function ErrorNotice({ title, message, onRetry }: { title: string; message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="animate-appear flex flex-wrap items-center gap-x-4 gap-y-3 rounded-lg border border-line bg-bad-soft px-4 py-3">
      <TriangleAlert aria-hidden className="h-5 w-5 shrink-0 text-bad" />
      <p className="min-w-0 flex-1 basis-56 text-sm">
        <strong className="font-semibold">{title}</strong> {message}
      </p>
      {onRetry && (
        <button type="button" onClick={onRetry} className="btn btn-small">
          <RotateCw aria-hidden className="h-3.5 w-3.5" />
          Try again
        </button>
      )}
    </div>
  );
}

export function EmptyNotice({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="panel animate-appear px-5 py-10 text-center">
      <Block height={44} className="mx-auto mb-4 w-16" />
      <p className="font-semibold">{title}</p>
      {children && <div className="mx-auto mt-1 max-w-md text-sm text-muted">{children}</div>}
    </div>
  );
}

/** A quiet block in the place of something that is still loading. */
export const Skeleton = ({ className }: { className: string }) => <span aria-hidden className={`block rounded bg-sunken ${className}`} />;

/** Tells screen readers what the blocks inside stand for. */
export function Loading({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="status">
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}
