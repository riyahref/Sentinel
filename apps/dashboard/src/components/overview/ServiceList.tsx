"use client";

import React, { useMemo, useRef, useState } from "react";
import { Plus, RotateCw, Search } from "lucide-react";
import { EmptyNotice } from "@/components/ui/Notice";
import { IncidentOverview, Service } from "@/lib/api";
import { useMediaQuery } from "@/lib/hooks";
import { StatusFilter, byUrgency, describeService } from "@/lib/serviceStatus";
import { ROW_GRID, ServiceRow } from "./ServiceRow";
import { StripLegend } from "./UptimeStrip";
import { useMovingRows } from "./useMovingRows";
import { History } from "./useOverview";

const FILTERS: Array<{ value: StatusFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "down", label: "Down" },
  { value: "attention", label: "Slow or recovering" },
  { value: "unknown", label: "No recent checks" },
  { value: "working", label: "Working" },
];

interface Props {
  services: Service[];
  incidents: IncidentOverview[];
  history: History | null;
  historyFailed: boolean;
  isLoading: boolean;
  onRefresh: () => void;
  /** Null for people who may not add services. */
  onAdd: (() => void) | null;
}

/** Problems first. A row moves when its service gets into trouble or out of it. */
export function ServiceList({ services, incidents, history, historyFailed, isLoading, onRefresh, onAdd }: Props) {
  const [text, setText] = useState("");
  const [filter, setFilter] = useState<StatusFilter>("all");
  const isWide = useMediaQuery("(min-width: 1280px)");
  const isPhone = useMediaQuery("(max-width: 767px)");

  const sorted = useMemo(() => [...services].sort(byUrgency), [services]);
  const found = useMemo(() => {
    const wanted = text.trim().toLowerCase();
    return wanted ? sorted.filter(({ name, url }) => `${name} ${url}`.toLowerCase().includes(wanted)) : sorted;
  }, [sorted, text]);
  const shown = filter === "all" ? found : found.filter((service) => describeService(service).group === filter);
  const countOf = (value: StatusFilter) => (value === "all" ? found.length : found.filter((service) => describeService(service).group === value).length);
  const incidentOf = useMemo(() => new Map(incidents.map((incident) => [incident.service_id, incident])), [incidents]);
  const list = useRef<HTMLUListElement>(null);
  useMovingRows(list, shown.map(({ id }) => id));

  return (
    <section aria-label="Services">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <h2 className="mr-auto text-lg font-semibold">Services</h2>
        <button type="button" onClick={onRefresh} disabled={isLoading} aria-busy={isLoading} className="flex min-h-[32px] items-center gap-1.5 rounded-md px-2.5 text-[13px] font-medium text-muted hover:bg-sunken hover:text-ink">
          <RotateCw aria-hidden className="h-3.5 w-3.5" />
          Refresh
        </button>
        {onAdd && (
          <button type="button" onClick={onAdd} className="btn">
            <Plus aria-hidden className="h-4 w-4" />
            Add service
          </button>
        )}
        <div className="relative w-full sm:w-60">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input type="search" aria-label="Find a service" placeholder="Find a service" value={text} onChange={(event) => setText(event.target.value)} className="field pl-9" />
        </div>
      </div>
      <div role="group" aria-label="Filter by status" className="mt-3 flex flex-wrap gap-1.5">
        {FILTERS.map(({ value, label }) => {
          const count = countOf(value);
          // Nobody needs to filter for a state that no service has.
          if (value !== "all" && value !== filter && count === 0) return null;
          return (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
              className={`min-h-[32px] rounded-md px-2.5 text-[13px] ${filter === value ? "bg-accent-soft font-semibold text-accent-ink" : "font-medium text-muted hover:bg-sunken hover:text-ink"}`}
            >
              {label} <span className={filter === value ? "" : "opacity-90"}>{count}</span>
            </button>
          );
        })}
      </div>

      {shown.length === 0 ? (
        <div className="mt-3">
          <EmptyNotice title={text.trim() ? `No service matches “${text.trim()}”.` : "No service is in this state."}>
            <button
              type="button"
              onClick={() => {
                setText("");
                setFilter("all");
              }}
              className="link"
            >
              Show all services
            </button>
          </EmptyNotice>
        </div>
      ) : (
        <div className="panel mt-3">
          <div aria-hidden className={`hidden gap-x-5 border-b border-line px-4 py-2 text-[13px] text-muted md:grid ${ROW_GRID}`}>
            <span>Service</span>
            <span>Last 30 days</span>
            <span className="text-right" title="Share of successful checks in the last 30 days">Uptime</span>
            <span className="text-right" title="Half of the checks in the last 24 hours were faster than this">Response</span>
            <span className="text-right">Last check</span>
          </div>
          <ul ref={list} className="divide-y divide-line">
            {shown.map((service) => (
              <li key={service.id} data-row={service.id}>
                <ServiceRow
                  service={service}
                  incident={incidentOf.get(service.id)}
                  counts={history ? history.byService[service.id] : historyFailed ? undefined : null}
                  from={history?.from ?? ""}
                  pitch={isWide ? 9 : isPhone ? 10 : 6}
                />
              </li>
            ))}
          </ul>
        </div>
      )}
      {shown.length > 0 && (
        <div className="mt-3 px-1">
          <StripLegend />
        </div>
      )}
    </section>
  );
}
