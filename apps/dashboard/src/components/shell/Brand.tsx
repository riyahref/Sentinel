import React from "react";
import Link from "next/link";

export function Brand({ href }: { href: string }) {
  return (
    <Link href={href} prefetch={false} className="inline-flex items-center gap-2 text-base font-semibold tracking-tight">
      {/* Three days: good, good, and one that needs a look. */}
      <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4">
        <rect x="0" y="0" width="4" height="16" rx="1" fill="var(--ink)" />
        <rect x="6" y="0" width="4" height="16" rx="1" fill="var(--ink)" />
        <rect x="12" y="0" width="4" height="7" rx="1" fill="var(--accent-ink)" />
        <rect x="12" y="9" width="4" height="7" rx="1" fill="var(--ink)" />
      </svg>
      Sentinel
    </Link>
  );
}
