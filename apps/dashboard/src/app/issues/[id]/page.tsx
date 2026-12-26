"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { IssueBadges } from "@/components/IssueBadges";
import { useAuth } from "@/context/AuthContext";
import { IssueDetail, IssueEvent, IssueStatus, fetchIssue, fetchIssueEvents, setIssueStatus } from "@/lib/api";

const ACTIONS: { status: IssueStatus; label: string }[] = [
  { status: "resolved", label: "Resolve" },
  { status: "ignored", label: "Ignore" },
  { status: "open", label: "Reopen" },
];

const Fact = ({ name, children }: { name: string; children: React.ReactNode }) => (
  <div>
    <dt className="text-xs font-semibold text-muted">{name}</dt>
    <dd className="text-sm text-ink">{children}</dd>
  </div>
);

/** Everything about an error was written by whoever sent it, so it is only ever shown as text. */
export default function IssuePage() {
  const { user } = useAuth();
  const id = useParams()?.id as string;
  const [issue, setIssue] = useState<IssueDetail | null>(null);
  const [events, setEvents] = useState<IssueEvent[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const attempt = useCallback(async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The request failed");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    let current = true;
    void attempt(async () => {
      const [detail, page] = await Promise.all([fetchIssue(id), fetchIssueEvents(id)]);
      if (!current) return;
      setIssue(detail);
      setEvents(page.events);
      setNextCursor(page.nextCursor);
    });
    return () => {
      current = false;
    };
  }, [id, attempt]);

  const changeStatus = (status: IssueStatus) => attempt(async () => setIssue(await setIssueStatus(id, status)));

  const loadOlder = (before: string) =>
    attempt(async () => {
      const page = await fetchIssueEvents(id, before);
      setEvents((current) => [...current, ...page.events]);
      setNextCursor(page.nextCursor);
    });

  return (
    <div className="space-y-6">
      <Link
        href={issue ? `/services/${issue.service_id}` : "/"}
        className="inline-flex items-center gap-2 text-xs font-semibold text-muted hover:text-ink"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to {issue?.service_name ?? "Services"}
      </Link>
      {error && (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      )}
      {issue && (
        <>
          <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
            <div className="min-w-0 space-y-2">
              <h1 className="text-xl md:text-2xl font-semibold text-ink break-words">{issue.title}</h1>
              {issue.culprit && <p className="text-xs font-mono text-muted break-words">{issue.culprit}</p>}
              <IssueBadges issue={issue} />
            </div>
            {user?.role === "admin" && (
              <div className="flex gap-3 shrink-0">
                {ACTIONS.filter(({ status }) => status !== issue.status).map(({ status, label }) => (
                  <button
                    key={status}
                    onClick={() => void changeStatus(status)}
                    disabled={busy}
                    className="btn"
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <section aria-label="Summary" className="panel p-6 rounded-lg">
            <dl className="grid grid-cols-2 lg:grid-cols-4 gap-5">
              <Fact name="Events">{issue.event_count.toLocaleString()}</Fact>
              <Fact name="First seen">{new Date(issue.first_seen_at).toLocaleString()}</Fact>
              <Fact name="Last seen">{new Date(issue.last_seen_at).toLocaleString()}</Fact>
              <Fact name="Releases">
                <span className="break-words">
                  {issue.releases.length === 0 ? "Not reported" : issue.releases.slice(0, 10).map(({ release }) => release).join(", ")}
                </span>
              </Fact>
            </dl>
          </section>

          <section aria-label="Events" className="panel p-6 rounded-lg space-y-4">
            <h2 className="text-lg font-bold text-ink">Events</h2>
            {events.length === 0 && !busy && <p className="text-xs text-muted">The events are older than 30 days and were deleted.</p>}
            <ul className="space-y-3">
              {events.map((event, index) => (
                <li key={event.id} className="bg-sunken rounded-lg border border-line p-4 space-y-2 text-xs text-ink">
                  <p className="text-sm text-ink whitespace-pre-wrap break-words">{event.message}</p>
                  <p className="text-muted break-words">
                    {[new Date(event.occurred_at).toLocaleString(), event.route, event.release && `release ${event.release}`].filter(Boolean).join(" · ")}
                  </p>
                  {event.stack_trace && (
                    <details open={index === 0}>
                      <summary className="cursor-pointer text-accent-ink">Stack trace</summary>
                      <pre className="mt-2 bg-sunken p-3 rounded-lg border border-line text-[11px] text-bad overflow-auto max-h-96">{event.stack_trace}</pre>
                    </details>
                  )}
                </li>
              ))}
            </ul>
            {nextCursor && (
              <button
                onClick={() => void loadOlder(nextCursor)}
                disabled={busy}
                className="btn"
              >
                Load older events
              </button>
            )}
          </section>
        </>
      )}
    </div>
  );
}
