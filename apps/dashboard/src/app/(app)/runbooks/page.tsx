"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Plus, Search } from "lucide-react";
import { EmptyNotice, ErrorNotice, Loading, Skeleton } from "@/components/ui/Notice";
import { TimeAgo } from "@/components/ui/Time";
import { useAuth } from "@/context/AuthContext";
import { RunbookOverview, fetchRunbooks } from "@/lib/api";
import { messageOf, plural } from "@/lib/format";
import { useTitle } from "@/lib/hooks";
import { RULE_TYPES } from "@/lib/rules";

/** Long enough that not every letter is a request. */
const TYPING_MS = 250;

function describeUse({ rule_types: types, service_ids: services }: RunbookOverview): string {
  const problems = types.length === 0 ? "Any problem" : types.map((type) => RULE_TYPES[type]?.label ?? type).join(", ");
  return `${problems} · ${services.length === 0 ? "All services" : plural(services.length, "service")}`;
}

export default function RunbooksPage() {
  const { user } = useAuth();
  const [text, setText] = useState("");
  const [runbooks, setRunbooks] = useState<RunbookOverview[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // An answer for earlier words may arrive last.
  const latest = useRef(0);
  const q = text.trim();
  useTitle("Runbooks");

  const load = useCallback(async (before?: string) => {
    const request = ++latest.current;
    try {
      const page = await fetchRunbooks({ q: q || undefined, before });
      if (request !== latest.current) return;
      setRunbooks((current) => (before && current ? [...current, ...page.runbooks] : page.runbooks));
      setNextCursor(page.nextCursor);
      setError(null);
    } catch (problem) {
      if (request === latest.current) setError(messageOf(problem));
    }
  }, [q]);
  useEffect(() => {
    const timer = setTimeout(() => void load(), q ? TYPING_MS : 0);
    return () => clearTimeout(timer);
  }, [load, q]);

  const canEdit = user?.role === "admin";
  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="title">Runbooks</h1>
          <p className="mt-1.5 max-w-[62ch] text-muted">Written steps for known problems. The ones that fit an incident are shown with its analysis.</p>
        </div>
        {canEdit && (
          <Link href="/runbooks/new" className="btn btn-primary">
            <Plus aria-hidden className="h-4 w-4" />
            Write a runbook
          </Link>
        )}
      </header>
      <div className="mt-6 space-y-4">
        <div className="relative w-full sm:w-80">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input type="search" maxLength={200} aria-label="Search the runbooks" placeholder="Search titles and text" value={text} onChange={(event) => setText(event.target.value)} className="field pl-9" />
        </div>
        {error && <ErrorNotice title="The runbooks didn't load." message={error} onRetry={() => void load()} />}
        {!runbooks && !error && (
          <Loading label="Loading the runbooks"><Skeleton className="h-56 w-full" /></Loading>
        )}
        {runbooks?.length === 0 && (q ? (
          <EmptyNotice title={`No runbook matches “${q}”.`}>
            <button type="button" onClick={() => setText("")} className="link">Show all runbooks</button>
          </EmptyNotice>
        ) : (
          <EmptyNotice title="No runbooks yet">Write down what you did the last time something broke. Next time, anyone can follow it.</EmptyNotice>
        ))}
        {runbooks && runbooks.length > 0 && (
          <ul aria-label="Runbooks" className="panel divide-y divide-line">
            {runbooks.map((runbook) => (
              <li key={runbook.id} className="animate-appear group relative grid gap-x-6 gap-y-0.5 px-4 py-3.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                <div className="min-w-0">
                  <Link href={`/runbooks/${runbook.id}`} className="block break-words font-semibold after:absolute after:inset-0 after:content-[''] group-hover:underline group-hover:underline-offset-2">{runbook.title}</Link>
                  <p className="text-sm text-muted">{describeUse(runbook)}</p>
                </div>
                <p className="text-sm text-muted">Changed <TimeAgo at={runbook.updated_at} /></p>
              </li>
            ))}
          </ul>
        )}
        {nextCursor && !q && <button type="button" onClick={() => void load(nextCursor)} className="btn">Load more runbooks</button>}
      </div>
    </>
  );
}
