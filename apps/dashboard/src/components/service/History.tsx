"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Nothing, Section } from "@/components/ui/Section";
import { Skeleton } from "@/components/ui/Notice";
import { StatusIcon } from "@/components/ui/Status";
import { Duration } from "@/components/ui/Time";
import { useToast } from "@/components/ui/Toast";
import { Deploy, Incident } from "@/lib/api";
import { formatExact, formatMoment, messageOf } from "@/lib/format";
import { whatHappened } from "@/lib/rules";

const FIRST = 20;

export function ServiceIncidents({ incidents }: { incidents: Incident[] | null }) {
  const [shown, setShown] = useState(FIRST);
  return (
    <Section title="Incidents">
      {!incidents && <Skeleton className="h-40 w-full" />}
      {incidents?.length === 0 && <Nothing>No incident so far. One opens when an alert rule of this service is broken.</Nothing>}
      {incidents && incidents.length > 0 && (
        <ul className="panel divide-y divide-line">
          {incidents.slice(0, shown).map(({ id, summary, opened_at: from, resolved_at: to }) => (
            <li key={id} className="group relative flex items-center gap-3 px-4 py-3">
              <StatusIcon tone={to ? "ok" : "bad"} />
              <div className="min-w-0 flex-1">
                <Link href={`/incidents/${id}`} className="block font-semibold after:absolute after:inset-0 after:content-[''] group-hover:underline group-hover:underline-offset-2">
                  {whatHappened(summary)}
                </Link>
                <p className="text-sm text-muted"><span className="inline-block first-letter:uppercase">{formatMoment(from)}</span></p>
              </div>
              <p className="shrink-0 text-right text-sm">
                <span className={to ? "text-muted" : "font-medium text-bad"}>{to ? "Resolved after" : "Open for"}</span>{" "}
                <span className="font-medium max-sm:block"><Duration from={from} to={to} /></span>
              </p>
            </li>
          ))}
        </ul>
      )}
      {incidents && incidents.length > shown && (
        <button type="button" onClick={() => setShown(shown + FIRST)} className="btn">Show older incidents</button>
      )}
    </Section>
  );
}

const EXAMPLE = `curl -X POST ORIGIN/v1/deploys \\
  -H "X-Sentinel-Key: $SENTINEL_DEPLOY_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"version": "1.4.0", "summary": "What changed"}'`;

export function Deploys({ deploys, canEdit, settingsHref, onOlder }: { deploys: { list: Deploy[]; nextCursor: string | null } | null; canEdit: boolean; settingsHref: string; onOlder: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const showToast = useToast();
  const loadOlder = async () => {
    setBusy(true);
    await onOlder().catch((problem) => showToast(messageOf(problem), "bad"));
    setBusy(false);
  };
  return (
    <Section title="Deploys" hint="Sentinel compares them with the start of an incident, because a new version is a common cause.">
      {!deploys && <Skeleton className="h-40 w-full" />}
      {deploys?.list.length === 0 && (
        <Nothing>
          No deploy was reported yet. Let your deploy script send one after each release
          {canEdit ? (
            <>
              , with a key from <Link href={settingsHref} className="link">Settings</Link>:
            </>
          ) : "."}
        </Nothing>
      )}
      {deploys?.list.length === 0 && canEdit && (
        <pre tabIndex={0} aria-label="Example" className="overflow-x-auto rounded-lg border border-line bg-sunken p-4 font-mono text-[13px] leading-relaxed">
          {EXAMPLE.replace("ORIGIN", window.location.origin)}
        </pre>
      )}
      {deploys && deploys.list.length > 0 && (
        <ul className="panel divide-y divide-line">
          {deploys.list.map(({ id, version, commit_sha: commit, summary, deployed_at: at }) => (
            <li key={id} className="grid gap-x-6 gap-y-0.5 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
              <div className="min-w-0">
                <p className="break-words font-semibold">
                  {version}
                  {commit && <span className="ml-2 font-mono text-xs font-normal text-muted">{commit.slice(0, 8)}</span>}
                </p>
                {summary && <p className="break-words text-sm text-muted">{summary}</p>}
              </div>
              <time dateTime={at} title={formatExact(at)} className="text-sm text-muted first-letter:uppercase">{formatMoment(at)}</time>
            </li>
          ))}
        </ul>
      )}
      {deploys?.nextCursor && (
        <button type="button" onClick={() => void loadOlder()} disabled={busy} aria-busy={busy} className="btn">{busy ? "Loading…" : "Load older deploys"}</button>
      )}
    </Section>
  );
}
