"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { IncidentBadge } from "@/components/IncidentBadge";
import { FIELD } from "@/components/Dialog";
import { IncidentOverview, fetchIncidents } from "@/lib/api";
import { connectLiveUpdates } from "@/lib/liveUpdates";

type Filter = "all" | "open" | "resolved";

export default function IncidentsPage() {
  const [filter, setFilter] = useState<Filter>("all");
  const [incidents, setIncidents] = useState<IncidentOverview[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // An answer for an earlier filter may arrive last.
  const latest = useRef(0);

  const load = useCallback(
    async (before?: string) => {
      const request = ++latest.current;
      try {
        const page = await fetchIncidents({ status: filter === "all" ? undefined : filter, before });
        if (request !== latest.current) return;
        setIncidents((current) => (before && current ? [...current, ...page.incidents] : page.incidents));
        setNextCursor(page.nextCursor);
        setError(null);
      } catch (err) {
        if (request === latest.current) setError(err instanceof Error ? err.message : "Failed to load the incidents");
      }
    },
    [filter]
  );

  useEffect(() => {
    void load();
    return connectLiveUpdates({ onIncidentChange: () => void load(), onReconnect: () => void load() });
  }, [load]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl md:text-3xl font-extrabold text-white">Incidents</h1>
        <label className="flex items-center gap-2 text-xs font-semibold text-slate-300">
          <span>Show</span>
          <select value={filter} onChange={(event) => setFilter(event.target.value as Filter)} className={FIELD}>
            <option value="all">All</option>
            <option value="open">Open</option>
            <option value="resolved">Resolved</option>
          </select>
        </label>
      </div>

      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
      {incidents?.length === 0 && <p className="glass-panel p-12 rounded-2xl text-center text-sm text-slate-400">No incidents</p>}
      <ul className="space-y-3">
        {incidents?.map((incident) => (
          <li key={incident.id}>
            <Link
              href={`/incidents/${incident.id}`}
              className="glass-card p-4 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <span className="min-w-0">
                <span className="block font-bold text-white">{incident.service_name}</span>
                <span className="block text-xs text-slate-400 truncate">{incident.summary}</span>
              </span>
              <span className="flex items-center gap-4 shrink-0">
                <span className="text-xs text-slate-400">{new Date(incident.opened_at).toLocaleString()}</span>
                <IncidentBadge incident={incident} />
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {nextCursor && (
        <button onClick={() => void load(nextCursor)} className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-800 text-sm text-slate-300 hover:text-white">
          Load older incidents
        </button>
      )}
    </div>
  );
}
