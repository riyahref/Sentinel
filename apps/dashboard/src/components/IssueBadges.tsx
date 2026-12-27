import React from "react";
import { EyeOff, RotateCcw, Sparkle } from "lucide-react";
import { StatusIcon } from "@/components/ui/Status";
import { Issue } from "@/lib/api";

const STATES = {
  open: { label: "Open", icon: <StatusIcon tone="bad" className="h-3.5 w-3.5" /> },
  resolved: { label: "Resolved", icon: <StatusIcon tone="ok" className="h-3.5 w-3.5" /> },
  ignored: { label: "Ignored", icon: <EyeOff aria-hidden className="h-3.5 w-3.5" /> },
};

export function IssueBadges({ issue }: { issue: Pick<Issue, "status" | "isNew" | "isRegressed"> }) {
  const { label, icon } = STATES[issue.status];
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <span className="tag text-ink">{icon}<span>{label}</span></span>
      {issue.isRegressed && <span className="tag text-warn" title="It was resolved, and happened again"><RotateCcw aria-hidden className="h-3 w-3" /><span>Back again</span></span>}
      {issue.isNew && <span className="tag text-ink"><Sparkle aria-hidden className="h-3 w-3" /><span>New</span></span>}
    </span>
  );
}
