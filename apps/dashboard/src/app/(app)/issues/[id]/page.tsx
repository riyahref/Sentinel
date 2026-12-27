"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { IssueBadges } from "@/components/IssueBadges";
import { CopyButton } from "@/components/ui/CopyButton";
import { ErrorNotice, Loading, Skeleton } from "@/components/ui/Notice";
import { Nothing, Section } from "@/components/ui/Section";
import { TimeAgo } from "@/components/ui/Time";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/context/AuthContext";
import { IssueDetail, IssueEvent, IssueStatus, fetchIssue, fetchIssueEvents, setIssueStatus } from "@/lib/api";
import { LOCALE, formatExact, formatMoment, messageOf } from "@/lib/format";
import { useTitle } from "@/lib/hooks";

const ACTIONS: { status: IssueStatus; label: string; hint: string; done: string }[] = [
  { status: "resolved", label: "Resolve", hint: "It is fixed. If it happens again, it opens again.", done: "Resolved. If it happens again, it opens again." },
  { status: "ignored", label: "Ignore", hint: "It is known and doesn't matter. It stays quiet.", done: "Ignored. It stays quiet." },
  { status: "open", label: "Reopen", hint: "It needs attention.", done: "Open again" },
];

const Fact = ({ name, children }: { name: string; children: React.ReactNode }) => (
  <div>
    <dt className="text-[13px] text-muted">{name}</dt>
    <dd className="break-words font-medium">{children}</dd>
  </div>
);

function EventRow({ event, isFirst }: { event: IssueEvent; isFirst: boolean }) {
  return (
    <li>
      <details open={isFirst} className="group">
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-0.5 px-4 py-2.5 text-sm hover:bg-sunken [&::-webkit-details-marker]:hidden">
          <span aria-hidden className="text-muted transition-transform duration-150 group-open:rotate-90">›</span>
          <span className="font-medium" title={formatExact(event.occurred_at)}><span className="inline-block first-letter:uppercase">{formatMoment(event.occurred_at)}</span></span>
          {event.route && <span className="min-w-0 truncate font-mono text-xs text-muted">{event.route}</span>}
          {event.release && <span className="ml-auto max-w-[40%] truncate text-[13px] text-muted">{event.release}</span>}
        </summary>
        <div className="space-y-3 px-4 pb-4">
          <p className="whitespace-pre-wrap break-words text-sm">{event.message}</p>
          {event.stack_trace && (
            <div>
              <div className="mb-2 flex items-center justify-between gap-4 text-[13px] text-muted">Stack trace<CopyButton text={event.stack_trace} /></div>
              <pre tabIndex={0} aria-label="Stack trace" className="max-h-96 overflow-auto rounded-md border border-line bg-canvas p-4 font-mono text-[13px] leading-relaxed">{event.stack_trace}</pre>
            </div>
          )}
        </div>
      </details>
    </li>
  );
}

/** Everything about an error was written by whoever sent it, so it is only ever shown as text. */
export default function IssuePage() {
  const { user } = useAuth();
  const showToast = useToast();
  const id = useParams()?.id as string;
  const [issue, setIssue] = useState<IssueDetail | null>(null);
  const [events, setEvents] = useState<IssueEvent[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useTitle(issue?.title);

  const load = useCallback(async () => {
    try {
      const [detail, page] = await Promise.all([fetchIssue(id), fetchIssueEvents(id)]);
      setIssue(detail);
      setEvents(page.events);
      setNextCursor(page.nextCursor);
      setError(null);
    } catch (problem) {
      setError(messageOf(problem));
    }
  }, [id]);
  useEffect(() => void load(), [load]);

  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    await work().catch((problem) => showToast(messageOf(problem), "bad"));
    setBusy(false);
  };
  const changeStatus = (status: IssueStatus, done: string) =>
    attempt(async () => {
      setIssue(await setIssueStatus(id, status));
      showToast(done);
    });
  const loadOlder = (before: string) =>
    attempt(async () => {
      const page = await fetchIssueEvents(id, before);
      setEvents((current) => [...current, ...page.events]);
      setNextCursor(page.nextCursor);
    });

  return (
    <div className="space-y-7">
      <Link href={issue ? `/services/${issue.service_id}?tab=errors` : "/overview"} className="inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-ink">
        <ArrowLeft aria-hidden className="h-4 w-4" />
        {issue ? `Errors of ${issue.service_name}` : "All services"}
      </Link>
      {error && <ErrorNotice title="The error didn't load." message={error} onRetry={() => void load()} />}
      {!issue && !error && (
        <Loading label="Loading the error">
          <Skeleton className="h-9 w-96 max-w-full" />
          <Skeleton className="mt-3 h-5 w-64 max-w-full" />
          <Skeleton className="mt-10 h-72 w-full" />
        </Loading>
      )}
      {issue && (
        <>
          <header className="flex flex-wrap items-start justify-between gap-x-8 gap-y-5">
            <div className="min-w-0 flex-1 basis-80">
              <IssueBadges issue={issue} />
              <h1 className="mt-3 break-words text-[24px] font-light leading-tight tracking-tight sm:text-[28px]">{issue.title}</h1>
              {issue.culprit && <p className="mt-2 break-all font-mono text-[13px] text-muted">{issue.culprit}</p>}
            </div>
            {user?.role === "admin" && (
              <div className="flex gap-2">
                {ACTIONS.filter(({ status }) => status !== issue.status).map(({ status, label, hint, done }) => (
                  <button key={status} type="button" title={hint} onClick={() => void changeStatus(status, done)} disabled={busy} className={`btn ${status === "resolved" ? "btn-primary" : "rounded-full"}`}>
                    {label}
                  </button>
                ))}
              </div>
            )}
          </header>
          <dl className="panel grid grid-cols-2 gap-x-6 gap-y-4 p-4 lg:grid-cols-4">
            <Fact name="Events">{issue.event_count.toLocaleString(LOCALE)}</Fact>
            <Fact name="First seen"><TimeAgo at={issue.first_seen_at} /></Fact>
            <Fact name="Last seen"><TimeAgo at={issue.last_seen_at} /></Fact>
            <Fact name="Versions">{issue.releases.length === 0 ? "Not reported" : issue.releases.slice(0, 10).map(({ release }) => release).join(", ")}</Fact>
          </dl>
          <Section title="Events" hint="The newest one is open. Choose another one to see its details.">
            {events.length === 0 ? <Nothing>The events are older than 30 days and were deleted.</Nothing> : (
              <ul className="panel divide-y divide-line overflow-hidden">
                {events.map((event, index) => <EventRow key={event.id} event={event} isFirst={index === 0} />)}
              </ul>
            )}
            {nextCursor && <button type="button" onClick={() => void loadOlder(nextCursor)} disabled={busy} aria-busy={busy} className="btn">Load older events</button>}
          </Section>
        </>
      )}
    </div>
  );
}
