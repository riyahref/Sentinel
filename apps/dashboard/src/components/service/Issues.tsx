"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { IssueBadges } from "@/components/IssueBadges";
import { ErrorNotice, Skeleton } from "@/components/ui/Notice";
import { Nothing, Section } from "@/components/ui/Section";
import { TimeAgo } from "@/components/ui/Time";
import { Issue, IssueStatus, fetchIssues } from "@/lib/api";
import { messageOf, plural } from "@/lib/format";

type Filter = IssueStatus | "all";
const EMPTY: Record<Filter, string> = {
  open: "No open errors. Your application can report errors with an API key of this service.",
  resolved: "Nothing was resolved yet.",
  ignored: "Nothing is ignored.",
  all: "No errors were reported. Your application can report them with an API key of this service.",
};

/** The errors of one service, grouped. */
export function Issues({ serviceId }: { serviceId: string }) {
  const [status, setStatus] = useState<Filter>("open");
  const [sort, setSort] = useState<"recent" | "priority">("priority");
  const [issues, setIssues] = useState<Issue[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // An answer for an earlier filter may arrive last.
  const latest = useRef(0);

  const load = useCallback(
    async (before?: string) => {
      const request = ++latest.current;
      try {
        const page = await fetchIssues(serviceId, { status: status === "all" ? undefined : status, sort, before });
        if (request !== latest.current) return;
        setIssues((current) => {
          if (!before || !current) return page.issues;
          const shown = new Set(current.map(({ id }) => id));
          return [...current, ...page.issues.filter(({ id }) => !shown.has(id))];
        });
        setNextCursor(page.nextCursor);
        setError(null);
      } catch (problem) {
        if (request === latest.current) setError(messageOf(problem));
      }
    },
    [serviceId, status, sort]
  );
  useEffect(() => void load(), [load]);

  const select = "field w-auto py-1.5";
  return (
    <Section
      title="Errors"
      hint="Reports with the same cause are one entry."
      action={
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2 text-muted">
            Show
            <select value={status} onChange={(event) => setStatus(event.target.value as Filter)} className={select}>
              <option value="open">Open</option>
              <option value="resolved">Resolved</option>
              <option value="ignored">Ignored</option>
              <option value="all">All</option>
            </select>
          </label>
          <label className="flex items-center gap-2 text-muted">
            Sort
            <select value={sort} onChange={(event) => setSort(event.target.value as "recent" | "priority")} className={select}>
              <option value="priority">Most important</option>
              <option value="recent">Latest</option>
            </select>
          </label>
        </div>
      }
    >
      {error && <ErrorNotice title="The errors didn't load." message={error} onRetry={() => void load()} />}
      {!issues && !error && <Skeleton className="h-40 w-full" />}
      {issues?.length === 0 && <Nothing>{EMPTY[status]}</Nothing>}
      {issues && issues.length > 0 && (
        <ul className="panel divide-y divide-line">
          {issues.map((issue) => (
            <li key={issue.id} className="animate-appear group relative grid gap-x-6 gap-y-1.5 px-4 py-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
              <div className="min-w-0">
                <Link href={`/issues/${issue.id}`} className="block break-words font-semibold after:absolute after:inset-0 after:content-[''] group-hover:underline group-hover:underline-offset-2 md:truncate">
                  {issue.title}
                </Link>
                {issue.culprit && <p className="truncate font-mono text-xs leading-5 text-muted">{issue.culprit}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm md:justify-end">
                <IssueBadges issue={issue} />
                <p className="text-muted md:min-w-[150px] md:text-right">
                  <span className="font-medium text-ink">{plural(issue.event_count, "event")}</span>, <TimeAgo at={issue.last_seen_at} />
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
      {nextCursor && <button type="button" onClick={() => void load(nextCursor)} className="btn">Load older errors</button>}
    </Section>
  );
}
