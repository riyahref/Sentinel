import React from "react";
import { IncidentOverview } from "@/lib/api";

export function IncidentBadge({ incident }: { incident: Pick<IncidentOverview, "resolved_at" | "acknowledged_at"> }) {
  const [label, style] = incident.resolved_at
    ? ["Resolved", "badge-up"]
    : incident.acknowledged_at
      ? ["Acknowledged", "badge-degraded"]
      : ["Open", "badge-down"];
  return <span className={`px-3 py-1 rounded-full text-xs font-extrabold uppercase tracking-wide ${style}`}>{label}</span>;
}
