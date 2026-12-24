import React from "react";
import { Issue } from "@/lib/api";

const STATUS = { open: ["Open", "badge-down"], resolved: ["Resolved", "badge-up"], ignored: ["Ignored", "badge-unknown"] } as const;

export function IssueBadges({ issue }: { issue: Pick<Issue, "status" | "isNew" | "isRegressed"> }) {
  const badges: (readonly [string, string])[] = [
    ...(issue.isRegressed ? [["Regressed", "badge-degraded"] as const] : []),
    ...(issue.isNew ? [["New", "badge-degraded"] as const] : []),
    STATUS[issue.status],
  ];
  return (
    <span className="flex items-center gap-2">
      {badges.map(([label, style]) => (
        <span key={label} className={`px-3 py-1 rounded-full text-xs font-extrabold uppercase tracking-wide ${style}`}>
          {label}
        </span>
      ))}
    </span>
  );
}
