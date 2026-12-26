import React from "react";
import { Bell, BellOff, BellRing, CircleCheck, CircleX, Eye, FileSearch, LucideIcon } from "lucide-react";
import { IncidentDetail } from "@/lib/api";
import { formatDuration, formatExact, formatMoment, plural } from "@/lib/format";
import { whatHappened } from "@/lib/rules";

const RESOLUTIONS = {
  recovered: "The service recovered",
  rule_disabled: "The alert rule was disabled",
  rule_archived: "The alert rule was deleted",
};

interface Entry {
  key: string;
  /** Null for a message that was not delivered: only its reason to be sent has a time. */
  at: string | null;
  text: string;
  detail?: string;
  Icon: LucideIcon;
  colour: string;
}

type IncidentEvent = IncidentDetail["events"][number];
type Delivery = IncidentDetail["deliveries"][number];

function describeEvent({ at, type, actor_type: actorType, actor_email: email, detail }: IncidentEvent): Entry {
  const actor = actorType === "user" ? ` by ${email ?? "a user"}` : "";
  const entry = { key: `${at} ${type}`, at, colour: "text-muted" };
  switch (type) {
    case "opened":
      return { ...entry, text: "Incident opened", detail: typeof detail.summary === "string" ? whatHappened(detail.summary) : undefined, Icon: CircleX, colour: "text-bad" };
    case "acknowledged":
      return { ...entry, text: `Acknowledged${actor}`, Icon: Eye };
    case "resolved":
      return { ...entry, text: `Resolved${actor}`, detail: RESOLUTIONS[detail.resolution as keyof typeof RESOLUTIONS], Icon: CircleCheck, colour: "text-ok" };
    case "investigated":
      return { ...entry, text: "Analysed by AI", Icon: FileSearch };
    default:
      return { ...entry, text: `${type}${actor}`, Icon: Bell };
  }
}

const REASONS: Record<string, string> = { opened: "that the incident opened", resolved: "that it was resolved", investigated: "about the analysis" };

function describeDelivery({ channel, event, status, attempts, last_error: error, sent_at: at }: Delivery): Entry {
  const name = channel.charAt(0).toUpperCase() + channel.slice(1);
  const about = REASONS[event] ?? `about “${event}”`;
  const entry = { key: `${channel} ${event}`, at };
  if (status === "sent") return { ...entry, text: `${name} was told ${about}`, Icon: Bell, colour: "text-muted" };
  if (status === "pending") {
    return { ...entry, text: `${name} is about to be told ${about}`, detail: attempts > 0 ? `${plural(attempts, "attempt")} so far${error ? `: ${error}` : ""}` : undefined, Icon: BellRing, colour: "text-warn" };
  }
  return { ...entry, text: `${name} was not told ${about}`, detail: `Failed after ${plural(attempts, "attempt")}${error ? `: ${error}` : ""}`, Icon: BellOff, colour: "text-bad" };
}

/** Events and messages in one order. A message without a time of its own follows the event that caused it. */
export function timelineOf({ events, deliveries }: Pick<IncidentDetail, "events" | "deliveries">): Entry[] {
  const undated = deliveries.filter(({ sent_at }) => sent_at === null);
  const dated = [...events.map((event) => ({ event, at: event.at })), ...deliveries.filter(({ sent_at }) => sent_at !== null).map((delivery) => ({ delivery, at: delivery.sent_at! }))]
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const placed: Delivery[] = [];
  const entries = dated.flatMap((item): Entry[] => {
    if ("delivery" in item) return [describeDelivery(item.delivery)];
    const caused = undated.filter((delivery) => delivery.event === item.event.type && !placed.includes(delivery));
    placed.push(...caused);
    return [describeEvent(item.event), ...caused.map(describeDelivery)];
  });
  return [...entries, ...undated.filter((delivery) => !placed.includes(delivery)).map(describeDelivery)];
}

export function Timeline({ incident }: { incident: IncidentDetail }) {
  const entries = timelineOf(incident);
  return (
    <section aria-label="Timeline">
      <h2 className="text-lg font-semibold">Timeline</h2>
      {entries.length === 0 ? (
        <p className="mt-2 text-sm text-muted">Nothing was recorded for this older incident.</p>
      ) : (
        <ol className="mt-4">
          {entries.map(({ key, at, text, detail, Icon, colour }, n) => (
            <li key={key} className="animate-appear relative flex gap-3 pb-5 last:pb-0">
              {n < entries.length - 1 && <span aria-hidden className="absolute bottom-1 left-[8.5px] top-6 w-px bg-line" />}
              <Icon aria-hidden strokeWidth={2.25} className={`mt-0.5 h-[18px] w-[18px] shrink-0 ${colour}`} />
              <div className="min-w-0 flex-1 text-sm">
                <p className="break-words font-medium">{text}</p>
                {detail && <p className="break-words text-muted">{detail}</p>}
                {at && (
                  <p className="text-[13px] text-muted first-letter:uppercase">
                    <time dateTime={at} title={formatExact(at)}>{formatMoment(at)}</time>
                    {n > 0 && Date.parse(at) - Date.parse(incident.opened_at) >= 60_000 && `, ${formatDuration(Date.parse(at) - Date.parse(incident.opened_at))} after the start`}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
