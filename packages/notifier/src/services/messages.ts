import { Message } from "../channels/channelInterface";
import { IncidentToAnnounce } from "../repositories/deliveriesRepository";

const RED = "#FF0000";
const GREEN = "#36a64f";
const YELLOW = "#daa038";
const LISTED_IN_SUMMARY = 10;

export type IncidentEvent = "opened" | "resolved" | "opened_and_resolved";

const REASONS = {
  recovered: "The service recovered",
  rule_disabled: "The alert rule was disabled",
  rule_archived: "The alert rule was deleted",
};

function titleOf(event: IncidentEvent, { serviceName, resolution }: IncidentToAnnounce): string {
  if (event === "opened") return `🚨 INCIDENT ALERT: ${serviceName}`;
  const recovered = !resolution || resolution === "recovered";
  if (event === "resolved") return `${recovered ? "✅ INCIDENT RECOVERED" : "☑️ INCIDENT CLOSED"}: ${serviceName}`;
  return `✅ INCIDENT OPENED AND ${recovered ? "RECOVERED" : "CLOSED"}: ${serviceName}`;
}

function durationOf({ openedAt, resolvedAt }: IncidentToAnnounce): string {
  const minutes = Math.round((resolvedAt!.getTime() - openedAt.getTime()) / 60_000);
  return minutes < 1 ? "less than a minute" : minutes < 120 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** The incident ID makes a repeated message recognisable: Slack may accept one that we then record as failed. */
export function incidentMessage(event: IncidentEvent, incident: IncidentToAnnounce): Message {
  return {
    text: `[SENTINEL] ${titleOf(event, incident)}`,
    color: event === "opened" ? RED : GREEN,
    fields: [
      { title: "Summary", value: incident.summary },
      ...(event === "opened" ? [] : [{ title: "Ended", value: REASONS[incident.resolution ?? "recovered"], short: true }]),
      ...(event === "opened" ? [] : [{ title: "Duration", value: durationOf(incident), short: true }]),
      { title: "Incident ID", value: incident.id, short: true },
      { title: "Opened", value: incident.openedAt.toISOString(), short: true },
    ],
  };
}

export function summaryMessage(titles: string[]): Message {
  const listed = titles.slice(0, LISTED_IN_SUMMARY);
  const rest = titles.length - listed.length;
  return {
    text: `[SENTINEL] ${titles.length} more incident updates in the last minute`,
    color: YELLOW,
    fields: [{ title: "Too many for single messages", value: [...listed, ...(rest > 0 ? [`and ${rest} more. See the dashboard`] : [])].join("\n") }],
  };
}

export const titleForSummary = titleOf;

export const testMessage = (): Message => ({ text: "[SENTINEL] This is a test message. Notifications work." });

export function selfAlertMessage({ name, state, text }: { name: string; state: string; text: string }): Message {
  const firing = state === "firing";
  return {
    text: `[SENTINEL] ${firing ? "⚠️ SENTINEL NEEDS ATTENTION" : "✅ SENTINEL IS FINE AGAIN"}: ${name}`,
    color: firing ? YELLOW : GREEN,
    fields: [{ title: "Detail", value: text }],
  };
}

export interface LegacyNotification {
  event: string;
  incidentId: string;
  serviceId?: string;
  serviceName?: string;
  summary?: string;
  timestamp?: string;
}

/** A message from a worker of the previous release, which put everything into the stream. */
export function legacyMessage(message: LegacyNotification): Message {
  const opened = message.event === "incident_opened";
  const service = message.serviceName || message.serviceId || "unknown service";
  return {
    text: `[SENTINEL] ${opened ? "🚨 INCIDENT ALERT" : "✅ INCIDENT RECOVERED"}: ${service}`,
    color: opened ? RED : GREEN,
    fields: [
      { title: "Summary", value: message.summary ?? "" },
      { title: "Incident ID", value: message.incidentId, short: true },
      { title: "Time", value: message.timestamp ?? "", short: true },
    ],
  };
}
