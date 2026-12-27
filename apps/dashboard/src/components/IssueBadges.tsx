import React from "react";
import { Issue } from "@/lib/api";

const STATUS = { open: ["Open", "tag !text-bad"], resolved: ["Resolved", "tag !text-ok"], ignored: ["Ignored", "tag"] } as const;

export function IssueBadges({ issue }: { issue: Pick<Issue, "status" | "isNew" | "isRegressed"> }) {
  const badges: (readonly [string, string])[] = [
    ...(issue.isRegressed ? [["Regressed", "tag !text-warn"] as const] : []),
    ...(issue.isNew ? [["New", "tag !text-warn"] as const] : []),
    STATUS[issue.status],
  ];
  return (
    <span className="flex items-center gap-2">
      {badges.map(([label, style]) => (
        <span key={label} className={`px-3 py-1 rounded-full text-xs font-semibold ${style}`}>
          {label}
        </span>
      ))}
    </span>
  );
}
