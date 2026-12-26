"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { IncidentState } from "@/components/ui/Status";
import { Duration } from "@/components/ui/Time";
import { useLiveUpdates } from "@/context/LiveContext";
import { CAUSES, IncidentOverview, InvestigationDetail, fetchLatestInvestigation } from "@/lib/api";
import { formatMoment } from "@/lib/format";
import { whatHappened } from "@/lib/rules";

/** With many incidents at once the causes would be a flood of requests, and the first ones say the most. */
const WITH_CAUSE = 3;

function LikelyCause({ incidentId }: { incidentId: string }) {
  const [investigation, setInvestigation] = useState<InvestigationDetail | null>(null);
  // Without it the incident is still complete, so a failure here is not worth a message.
  const load = useCallback(() => void fetchLatestInvestigation(incidentId).then(setInvestigation, () => undefined), [incidentId]);
  useEffect(load, [load]);
  useLiveUpdates({ onInvestigationChange: (change) => change.incidentId === incidentId && load(), onReconnect: load });

  const report = investigation?.report ?? investigation?.heuristic_report;
  if (!report || report.category === "insufficient_evidence") return null;
  return (
    <p className="animate-appear mt-2 text-sm">
      Likely cause: <strong className="font-semibold">{CAUSES[report.category]}.</strong>{" "}
      <span className="text-muted">{investigation?.report ? "From AI. Experimental, can be wrong." : "From fixed rules, can be wrong."}</span>
    </p>
  );
}

export function OpenIncidents({ incidents }: { incidents: IncidentOverview[] }) {
  if (incidents.length === 0) return null;
  return (
    <section aria-label="Open incidents">
      <h2 className="text-lg font-semibold">{incidents.length === 1 ? "Open incident" : `${incidents.length} open incidents`}</h2>
      <ul className="panel mt-3 divide-y divide-line">
        {incidents.map((incident, n) => (
          <li key={incident.id} className="animate-appear group relative flex flex-col gap-x-6 gap-y-3 p-4 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Link href={`/incidents/${incident.id}`} className="font-semibold after:absolute after:inset-0 after:content-[''] group-hover:underline group-hover:underline-offset-2">
                  {incident.service_name}: {whatHappened(incident.summary)}
                </Link>
                <IncidentState incident={incident} />
              </p>
              <p className="mt-0.5 text-sm text-muted">
                For <Duration from={incident.opened_at} />, since {formatMoment(incident.opened_at)}
              </p>
              {n < WITH_CAUSE && <LikelyCause incidentId={incident.id} />}
            </div>
            <span aria-hidden className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-accent-ink">
              See what to do
              <ArrowRight className="h-4 w-4" />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
