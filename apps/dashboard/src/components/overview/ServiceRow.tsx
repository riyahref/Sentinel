"use client";

import React, { memo, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Duration, TimeAgo } from "@/components/ui/Time";
import { StatusIcon, TONE_TEXT } from "@/components/ui/Status";
import { DailyCounts, IncidentOverview, Service } from "@/lib/api";
import { formatMs, formatUptimeShort } from "@/lib/format";
import { describeService } from "@/lib/serviceStatus";
import { UptimeStrip } from "./UptimeStrip";

export const ROW_GRID = "xl:grid-cols-[minmax(0,1fr)_268px_80px_88px_96px] md:grid-cols-[minmax(0,1fr)_178px_64px_72px_88px]";

/** Counts the changes of a value after the first one. */
function useChanges(value: unknown): number {
  const [changes, setChanges] = useState(0);
  const last = useRef(value);
  useEffect(() => {
    if (last.current === value) return;
    last.current = value;
    setChanges((count) => count + 1);
  }, [value]);
  return changes;
}

/** A number that fades in when it changes. */
const Figure = ({ children }: { children: string }) => (
  <span key={children} className="animate-appear inline-block">
    {children}
  </span>
);

interface Props {
  service: Service;
  incident: IncidentOverview | undefined;
  /** Null while it is loading, undefined when it could not be loaded. */
  counts: DailyCounts | null | undefined;
  from: string;
  pitch: number;
}

export const ServiceRow = memo(function ServiceRow({ service, incident, counts, from, pitch }: Props) {
  const { tone, label } = describeService(service);
  const changes = useChanges(label);
  const uptime = formatUptimeShort(service.uptime["30d"]);
  const response = service.uptime["24h"] === null || !service.latency ? "–" : formatMs(service.latency.p50);
  return (
    <div className={`group relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2.5 px-4 py-3 md:min-h-[54px] md:gap-x-5 md:py-1.5 ${ROW_GRID}`}>
      {changes > 0 && <span key={changes} aria-hidden className={`animate-highlight pointer-events-none absolute inset-0 ${tone === "ok" ? "bg-accent-soft" : tone === "warn" ? "bg-warn-soft" : tone === "bad" ? "bg-bad-soft" : "bg-sunken"}`} />}
      <div className="relative flex min-w-0 items-center gap-3">
        <StatusIcon tone={tone} />
        <div className="min-w-0">
          {/* Without prefetch, or scrolling through 100 services would load 100 pages. */}
          <Link href={`/services/${service.id}`} prefetch={false} className="block truncate font-semibold after:absolute after:inset-0 after:content-[''] group-hover:underline group-hover:underline-offset-2">
            {service.name}
          </Link>
          <p className={`truncate text-[13px] leading-5 ${tone === "ok" ? "text-muted" : `font-medium ${TONE_TEXT[tone]}`}`}>
            {label}
            {incident && (
              <>
                {" · "}
                <span title="Since the incident opened"><Duration from={incident.opened_at} /></span>
              </>
            )}
          </p>
        </div>
      </div>

      <div className="col-span-2 row-start-2 md:col-span-1 md:row-start-auto">
        {counts ? (
          <UptimeStrip name={service.name} from={from} counts={counts} pitch={pitch} />
        ) : (
          <span className={`flex h-[26px] items-center text-[13px] text-muted ${counts === null ? "rounded bg-sunken" : ""}`}>{counts === undefined && "Not available"}</span>
        )}
      </div>

      <dl className="contents text-sm md:text-right">
        <div className="col-start-2 row-start-1 text-right md:col-start-auto md:row-start-auto">
          <dt className="sr-only">Uptime, 30 days</dt>
          <dd className="font-medium"><Figure>{uptime}</Figure></dd>
        </div>
        <div className="flex gap-1.5 text-[13px] text-muted md:block md:text-sm md:text-ink">
          <dt className="md:sr-only">Response time</dt>
          <dd><Figure>{response}</Figure></dd>
        </div>
        <div className="flex justify-end gap-1.5 text-[13px] text-muted md:block">
          <dt className="md:sr-only">Checked</dt>
          <dd data-testid="last-check">{service.lastCheckAt ? <TimeAgo at={service.lastCheckAt} /> : "Not yet"}</dd>
        </div>
      </dl>
    </div>
  );
});
