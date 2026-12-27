"use client";

import React from "react";
import Link from "next/link";
import { Section } from "@/components/ui/Section";
import { Skeleton } from "@/components/ui/Notice";
import { StatusIcon } from "@/components/ui/Status";
import { TimeAgo } from "@/components/ui/Time";
import { Check, Deploy, Incident, Service, ServiceMetrics } from "@/lib/api";
import { formatExact, formatMs, formatUptimeShort } from "@/lib/format";
import { ResponseChart } from "./ResponseChart";
import type { Range } from "./useService";

export const RANGES: Array<{ value: Range; label: string; words: string }> = [
  { value: "24h", label: "24 hours", words: "last 24 hours" },
  { value: "7d", label: "7 days", words: "last 7 days" },
  { value: "30d", label: "30 days", words: "last 30 days" },
];

function Figure({ name, value, hint }: { name: string; value: string; hint: string }) {
  return (
    <div className="border-line px-4 py-3.5 max-sm:odd:border-r max-sm:[&:nth-child(n+3)]:border-t sm:border-l sm:first:border-l-0">
      <dt className="text-[13px] text-muted">{name}</dt>
      <dd key={value} className="animate-appear mt-0.5 text-[26px] font-light leading-tight tracking-tight">{value}</dd>
      <dd className="mt-0.5 text-[13px] leading-[1.4] text-muted">{hint}</dd>
    </div>
  );
}

function Figures({ metrics, words }: { metrics: ServiceMetrics; words: string }) {
  const { uptime, coverage, latency } = metrics;
  const time = (ms: number | null) => (ms === null ? "–" : `${latency.estimated ? "~" : ""}${formatMs(ms)}`);
  const note = latency.estimated ? ", estimate" : "";
  return (
    <dl aria-label={`Figures, ${words}`} className="panel grid grid-cols-2 sm:grid-cols-4">
      <Figure name="Uptime" value={formatUptimeShort(uptime)} hint={coverage >= 0.995 ? "Checked all the time" : `Checked ${Math.round(coverage * 100)}% of the time`} />
      <Figure name="Usual response" value={time(latency.p50)} hint={`Half were faster${note}`} />
      <Figure name="Slow response" value={time(latency.p95)} hint={`95% were faster${note}`} />
      <Figure name="Slowest 1%" value={time(latency.p99)} hint={`99% were faster${note}`} />
    </dl>
  );
}

function describeResult({ success, status_code: status, error_message: error }: Check): string {
  if (success) return `HTTP ${status}`;
  // The expected status is said above the list.
  if (status && error?.startsWith("Expected")) return `HTTP ${status}`;
  return error || (status ? `HTTP ${status}` : "No answer");
}

function RecentChecks({ checks, interval }: { checks: Check[]; interval: number }) {
  if (checks.length === 0) return <p className="text-sm text-muted">No check ran in the last 24 hours. The first result of a new service arrives within {interval} seconds.</p>;
  return (
    <ul className="panel divide-y divide-line text-sm">
      {checks.map((check) => (
        <li key={check.checked_at} className="animate-appear grid grid-cols-[18px_minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-2 sm:grid-cols-[18px_minmax(0,1fr)_80px_96px]">
          <StatusIcon tone={check.success ? "ok" : "bad"} />
          <span className="min-w-0 truncate" title={describeResult(check)}>
            <span className={check.success ? "" : "font-medium text-bad"}>{check.success ? "Succeeded" : "Failed"}</span>
            <span className="text-muted"> · {describeResult(check)}</span>
          </span>
          <span className="hidden text-right sm:block">{check.latency_ms === null ? "–" : formatMs(check.latency_ms)}</span>
          <span className="text-right text-muted" title={formatExact(check.checked_at)}><TimeAgo at={check.checked_at} /></span>
        </li>
      ))}
    </ul>
  );
}

interface Props {
  service: Service;
  metrics: ServiceMetrics | null;
  checks: Check[] | null;
  incidents: Incident[] | null;
  deploys: Deploy[] | null;
  range: Range;
  hrefOf: (range: Range) => string;
}

export function ServiceOverview({ service, metrics, checks, incidents, deploys, range, hrefOf }: Props) {
  // While another range is loading, the old picture stays, dimmed, so nothing jumps.
  const isStale = metrics !== null && metrics.range !== range;
  const { words } = RANGES.find(({ value }) => value === (metrics?.range ?? range))!;
  return (
    <div className="space-y-9">
      <Section
        title="Response time and uptime"
        action={
          <div role="group" aria-label="Time range" className="flex gap-1">
            {RANGES.map(({ value, label }) => (
              <Link key={value} href={hrefOf(value)} replace scroll={false} aria-current={range === value ? "true" : undefined} className={`flex min-h-[32px] items-center rounded-md px-2.5 text-[13px] ${range === value ? "bg-sunken font-semibold" : "font-medium text-muted hover:bg-sunken hover:text-ink"}`}>
                {label}
              </Link>
            ))}
          </div>
        }
      >
        {metrics ? (
          <div aria-busy={isStale} className={`space-y-3 transition-opacity duration-150 ${isStale ? "opacity-50" : ""}`}>
            <Figures metrics={metrics} words={words} />
            <div className="panel px-3 pb-4 pt-3 sm:px-4">
              <ResponseChart metrics={metrics} incidents={incidents ?? []} deploys={deploys ?? []} />
            </div>
          </div>
        ) : (
          <>
            <Skeleton className="h-[104px] w-full" />
            <Skeleton className="h-[364px] w-full" />
          </>
        )}
      </Section>
      <Section title="Latest checks" hint={`Sentinel calls the address every ${service.check_interval_seconds} seconds and expects HTTP ${service.expected_status_code}.`}>
        {checks ? <RecentChecks checks={checks} interval={service.check_interval_seconds} /> : <Skeleton className="h-64 w-full" />}
      </Section>
    </div>
  );
}
