"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { EmptyNotice, ErrorNotice, Loading, Skeleton } from "@/components/ui/Notice";
import { IncidentState } from "@/components/ui/Status";
import { Duration } from "@/components/ui/Time";
import { useLiveUpdates } from "@/context/LiveContext";
import { IncidentOverview, fetchIncidents } from "@/lib/api";
import { formatMoment, messageOf } from "@/lib/format";
import { useTitle } from "@/lib/hooks";
import { whatHappened } from "@/lib/rules";

type Filter = "all" | "open" | "resolved";
const FILTERS: Array<{ value: Filter; label: string; empty: string }> = [
  { value: "all", label: "All", empty: "No incidents" },
  { value: "open", label: "Open", empty: "No open incidents" },
  { value: "resolved", label: "Resolved", empty: "No resolved incidents" },
];

function IncidentRow({ incident }: { incident: IncidentOverview }) {
  return (
    <li className="animate-appear group relative grid gap-x-6 gap-y-1 px-4 py-3.5 sm:grid-cols-[136px_minmax(0,1fr)_auto] sm:items-center">
      <IncidentState incident={incident} />
      <div className="min-w-0">
        <Link href={`/incidents/${incident.id}`} className="block font-semibold after:absolute after:inset-0 after:content-[''] group-hover:underline group-hover:underline-offset-2 sm:truncate">
          {incident.service_name}
        </Link>
        <p className="text-sm text-muted sm:truncate">{whatHappened(incident.summary)}</p>
      </div>
      <p className="text-sm text-muted sm:text-right">
        <span className="font-medium text-ink">
          <Duration from={incident.opened_at} to={incident.resolved_at} />
        </span>
        <span className="sm:block sm:first-letter:uppercase">
          <span className="sm:hidden">, </span>
          {formatMoment(incident.opened_at)}
        </span>
      </p>
    </li>
  );
}

export default function IncidentsPage() {
  const [filter, setFilter] = useState<Filter>("all");
  const [incidents, setIncidents] = useState<IncidentOverview[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  // An answer for an earlier filter may arrive last.
  const latest = useRef(0);
  useTitle("Incidents");

  const load = useCallback(
    async (before?: string) => {
      const request = ++latest.current;
      setIsLoadingMore(before !== undefined);
      try {
        const page = await fetchIncidents({ status: filter === "all" ? undefined : filter, before });
        if (request !== latest.current) return;
        setIncidents((current) => (before && current ? [...current, ...page.incidents] : page.incidents));
        setNextCursor(page.nextCursor);
        setError(null);
      } catch (problem) {
        if (request === latest.current) setError(messageOf(problem));
      }
      if (request === latest.current) setIsLoadingMore(false);
    },
    [filter]
  );
  useEffect(() => void load(), [load]);
  useLiveUpdates({ onIncidentChange: () => void load(), onReconnect: () => void load() });

  const choose = (value: Filter) => {
    if (value === filter) return;
    setIncidents(null);
    setNextCursor(null);
    setFilter(value);
  };

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-semibold leading-tight tracking-tight sm:text-[30px]">Incidents</h1>
          <p className="mt-1.5 text-muted">An incident opens when an alert rule is broken, and resolves when the service is healthy again.</p>
        </div>
        <div role="group" aria-label="Show" className="flex gap-1.5">
          {FILTERS.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => choose(value)}
              className={`min-h-[36px] rounded-md px-3 text-sm ${filter === value ? "bg-accent-soft font-semibold text-accent-ink" : "font-medium text-muted hover:bg-sunken hover:text-ink"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      <div className="mt-6 space-y-4">
        {error && <ErrorNotice title="The incidents didn't load." message={error} onRetry={() => void load()} />}
        {!incidents && !error && (
          <Loading label="Loading the incidents">
            <div className="panel divide-y divide-line">
              {Array.from({ length: 5 }, (_, n) => (
                <div key={n} className="flex items-center gap-6 px-4 py-3.5">
                  <Skeleton className="h-5 w-24" />
                  <Skeleton className="h-11 flex-1" />
                </div>
              ))}
            </div>
          </Loading>
        )}
        {incidents?.length === 0 && (
          <EmptyNotice title={FILTERS.find(({ value }) => value === filter)!.empty}>
            {filter !== "resolved" && "When an alert rule is broken, the incident appears here at once. Alert rules belong to a service: open one to add them."}
          </EmptyNotice>
        )}
        {incidents && incidents.length > 0 && (
          <ul className="panel divide-y divide-line">
            {incidents.map((incident) => (
              <IncidentRow key={incident.id} incident={incident} />
            ))}
          </ul>
        )}
        {nextCursor && (
          <button type="button" onClick={() => void load(nextCursor)} disabled={isLoadingMore} aria-busy={isLoadingMore} className="btn">
            {isLoadingMore ? "Loading…" : "Load older incidents"}
          </button>
        )}
      </div>
    </>
  );
}
