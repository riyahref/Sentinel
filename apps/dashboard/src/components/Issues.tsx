"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Bug } from "lucide-react";
import { FIELD } from "@/components/Dialog";
import { IssueBadges } from "@/components/IssueBadges";
import { Issue, IssueStatus, fetchIssues } from "@/lib/api";

/** The errors of one service, grouped. Loads again whenever `reloadOn` changes. */
export function Issues({ serviceId, reloadOn }: { serviceId: string; reloadOn: unknown }) {
  const [status, setStatus] = useState<IssueStatus | "all">("open");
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
      } catch (err) {
        if (request === latest.current) setError(err instanceof Error ? err.message : "Failed to load the issues");
      }
    },
    [serviceId, status, sort]
  );

  useEffect(() => {
    void load();
  }, [load, reloadOn]);

  return (
    <section aria-label="Issues" className="glass-panel p-6 rounded-2xl space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-white flex items-center gap-2">
          <Bug className="w-5 h-5 text-purple-400" />
          Issues
        </h2>
        <div className="flex items-center gap-4 text-xs font-semibold text-slate-300">
          <label className="flex items-center gap-2">
            <span>Show</span>
            <select value={status} onChange={(event) => setStatus(event.target.value as IssueStatus | "all")} className={FIELD}>
              <option value="open">Open</option>
              <option value="resolved">Resolved</option>
              <option value="ignored">Ignored</option>
              <option value="all">All</option>
            </select>
          </label>
          <label className="flex items-center gap-2">
            <span>Sort</span>
            <select value={sort} onChange={(event) => setSort(event.target.value as "recent" | "priority")} className={FIELD}>
              <option value="priority">Priority</option>
              <option value="recent">Last seen</option>
            </select>
          </label>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
      {issues?.length === 0 && <p className="p-8 text-center text-xs text-slate-400">No issues</p>}
      <ul className="space-y-3">
        {issues?.map((issue) => (
          <li key={issue.id}>
            <Link
              href={`/issues/${issue.id}`}
              className="bg-slate-900/80 border border-slate-800/80 hover:border-slate-600 p-4 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-white truncate">{issue.title}</span>
                <span className="block text-xs font-mono text-slate-400 truncate">{issue.culprit}</span>
              </span>
              <span className="flex items-center gap-4 shrink-0 text-xs text-slate-400">
                <span>
                  {issue.event_count.toLocaleString()} {issue.event_count === 1 ? "event" : "events"}, last {new Date(issue.last_seen_at).toLocaleString()}
                </span>
                <IssueBadges issue={issue} />
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {nextCursor && (
        <button onClick={() => void load(nextCursor)} className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-800 text-sm text-slate-300 hover:text-white">
          Load older issues
        </button>
      )}
    </section>
  );
}
