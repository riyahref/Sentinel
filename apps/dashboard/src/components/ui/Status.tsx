import React from "react";
import { CircleCheck, CircleDashed, CircleX, Eye, TriangleAlert } from "lucide-react";

export type Tone = "ok" | "warn" | "bad" | "none";

/** A shape of its own for each state, so nobody has to tell them apart by colour. */
const ICONS = { ok: CircleCheck, warn: TriangleAlert, bad: CircleX, none: CircleDashed };
export const TONE_TEXT = { ok: "text-ok", warn: "text-warn", bad: "text-bad", none: "text-muted" };

export function StatusIcon({ tone, className = "h-[18px] w-[18px]" }: { tone: Tone; className?: string }) {
  const Icon = ICONS[tone];
  return <Icon aria-hidden strokeWidth={2.25} className={`shrink-0 ${TONE_TEXT[tone]} ${className}`} />;
}

export function incidentState(incident: { resolved_at: string | null; acknowledged_at: string | null }): { label: string; tone: Tone } {
  if (incident.resolved_at) return { label: "Resolved", tone: "ok" };
  return incident.acknowledged_at ? { label: "Acknowledged", tone: "warn" } : { label: "Open", tone: "bad" };
}

/** Whether an incident is over, and whether somebody takes care of it. */
export function IncidentState({ incident }: { incident: Parameters<typeof incidentState>[0] }) {
  const { label, tone } = incidentState(incident);
  return (
    <span className={`inline-flex items-center gap-1.5 text-sm font-semibold ${TONE_TEXT[tone]}`}>
      {label === "Acknowledged" ? <Eye aria-hidden strokeWidth={2.25} className="h-[18px] w-[18px] shrink-0" /> : <StatusIcon tone={tone} />}
      <span>{label}</span>
    </span>
  );
}
