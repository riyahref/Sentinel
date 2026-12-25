import { Evidence } from "@sentinel/shared";
import { CheckBucket, CheckFacts, DeployFacts, IssueDetail, IssueFacts, PastCause, RelatedIncident, RunbookSection, TimeRange } from "./queries";
import { cleanText } from "./redact";

/** A service as the model knows it: "SVC1" is the one with the incident. It never sees a real ID. */
export interface KnownService {
  id: string;
  name: string;
  alias: string;
}

/** Puts the names back into text that is shown to people. */
export function withNames(text: string, services: KnownService[]): string {
  return services.reduce((result, { alias, name }) => {
    const shown = cleanText(name, 80);
    return result.split(`${alias} (${shown})`).join(shown).replace(new RegExp(`\\b${alias}\\b`, "g"), () => shown);
  }, text);
}

const TITLE_LENGTH = 220;
const SUMMARY_LENGTH = 200;
const SECTION_LENGTH = 700;

/** Seconds are precise enough, and shorter. */
export const time = (at: Date) => `${at.toISOString().slice(0, 19)}Z`;
const clock = (at: Date) => at.toISOString().slice(11, 19);
export const range = ({ from, to }: TimeRange) => `${time(from)} to ${time(to)}`;

export function duration(ms: number): string {
  const seconds = Math.round(Math.abs(ms) / 1000);
  if (seconds < 120) return `${seconds}s`;
  if (seconds < 7200) return `${Math.round(seconds / 60)} min`;
  return seconds < 172_800 ? `${Math.round(seconds / 3600)} hours` : `${Math.round(seconds / 86_400)} days`;
}

export const relative = (at: Date, to: Date, what: string) => `${duration(at.getTime() - to.getTime())} ${at <= to ? "before" : "after"} ${what}`;

const record = (kind: Evidence["kind"], service: KnownService | null, recordId: string | null, at: Date | null, text: string): Evidence => ({
  kind,
  text,
  serviceId: service?.id ?? null,
  recordId,
  at: at?.toISOString() ?? null,
});

const countOf = (counts: Record<string, number>) => Object.entries(counts).map(([failure, n]) => `${cleanText(failure, 60)} x${n}`).join(", ");

export function describeChecks(service: KnownService, buckets: CheckBucket[], searched: TimeRange, failingSince: Date | null, latest: CheckFacts[] = []): Evidence {
  const where = `Checks of ${service.alias} from ${range(searched)}`;
  if (buckets.length === 0) return record("checks", service, null, null, `${where}: none were stored. This is missing data, not a sign of health.`);
  const checks = buckets.reduce((sum, bucket) => sum + bucket.checks, 0);
  const failed = buckets.reduce((sum, bucket) => sum + bucket.failed, 0);
  const lines = buckets.map(({ start, checks: n, failed: bad, p95Ms, failures }) => `${clock(start)} ${bad}/${n} failed${bad ? ` (${countOf(failures)})` : ""}, p95 latency ${p95Ms}ms`);
  // Quiet steps say nothing, so only the ends of a long list and the steps with failures stay.
  const shown = lines.length <= 6 ? lines : lines.filter((_, n) => n < 1 || n >= lines.length - 3 || buckets[n].failed > 0).slice(-6);
  const single = latest.map(({ at, failure, latencyMs }) => `${clock(at)} ${cleanText(failure ?? "ok", 60)} ${latencyMs}ms`);
  return record("checks", service, null, failingSince,
    `${where}: ${failed} of ${checks} failed${failingSince ? `, all since ${time(failingSince)}` : ""}. In steps of 5 minutes: ${shown.join("; ")}.${single.length ? ` Newest first: ${single.join("; ")}.` : ""}`);
}

/** The part of a stack that belongs to the program itself. */
function ownFrames(stack: string | null): string {
  const frames = (stack ?? "").split("\n").filter((line) => /^\s*at /.test(line));
  const own = frames.filter((line) => !/node_modules|node:|\(native|internal\//.test(line));
  return (own.length ? own : frames).slice(0, 3).map((line) => line.trim().slice(3, 160)).join(" < ");
}

const stateOf = (issue: { status: string; firstSeenAt: Date; regressedAt: Date | null }, from: Date) =>
  issue.firstSeenAt >= from ? "new" : issue.regressedAt && issue.regressedAt >= from ? "came back after it was resolved" : `known since ${time(issue.firstSeenAt)}`;

export function describeIssue(service: KnownService, issue: IssueFacts, searched: TimeRange, detail: IssueDetail | null = null): Evidence {
  const sample = detail?.sample && ` Newest event: "${cleanText(detail.sample.message, 300)}" at ${cleanText(ownFrames(detail.sample.stackTrace), 360) || "an unknown place"}${detail.sample.route ? `, route ${cleanText(detail.sample.route, 100)}` : ""}.`;
  return record("issue", service, issue.id, issue.firstInRange,
    `Error in ${service.alias}, ${stateOf(issue, searched.from)}: "${cleanText(issue.title, TITLE_LENGTH)}"${issue.culprit ? ` in ${cleanText(issue.culprit, 100)}` : ""}. ${issue.events} events from ${time(issue.firstInRange)} to ${time(issue.lastInRange)}${issue.releases.length ? `, releases ${cleanText(issue.releases.slice(0, 3).join(", "), 100)}` : ""}.${sample || ""}`);
}

export function describeIssueDetail(service: KnownService, detail: IssueDetail): Evidence {
  const { sample } = detail;
  const event = sample
    ? ` Newest event at ${time(sample.at)}${sample.route ? `, route ${cleanText(sample.route, 100)}` : ""}${sample.release ? `, release ${cleanText(sample.release, 64)}` : ""}: "${cleanText(sample.message, 600)}". Stack: ${cleanText((sample.stackTrace ?? "none").split("\n").slice(0, 12).join("\n"), 1200)}`
    : " Its events were deleted by the retention.";
  return record("issue", service, detail.id, detail.firstSeenAt,
    `Error in ${service.alias}, ${detail.status}, first seen ${time(detail.firstSeenAt)}, ${detail.totalEvents} events in total: "${cleanText(detail.title, TITLE_LENGTH)}".${event}`);
}

export function describeDeploy(service: KnownService, deploy: DeployFacts, onset: Date): Evidence {
  return record("deploy", service, deploy.id, deploy.deployedAt,
    `Deploy of ${service.alias}: version ${cleanText(deploy.version, 100)} at ${time(deploy.deployedAt)}, ${relative(deploy.deployedAt, onset, "the problem began")}. ${deploy.summary ? `Its author wrote: "${cleanText(deploy.summary, SUMMARY_LENGTH)}"` : "No summary."}`);
}

export function describeIncident(service: KnownService, incident: RelatedIncident, onset: Date): Evidence {
  return record("incident", service, incident.id, incident.openedAt,
    `Incident of ${service.alias} (${cleanText(service.name, 80)}), rule ${incident.ruleType ?? "unknown"}, opened ${time(incident.openedAt)}, ${relative(incident.openedAt, onset, "the problem began")}, ${incident.resolvedAt ? `resolved ${time(incident.resolvedAt)}` : "still open"}.`);
}

export function describePastCause(service: KnownService, past: PastCause): Evidence {
  return record("past_cause", service, past.id, past.openedAt,
    `An earlier incident of the same rule, opened ${time(past.openedAt)}. A person confirmed the cause ${past.category}: "${cleanText(past.cause, 300)}"`);
}

export function describeRunbook({ runbookId, title, version, section }: RunbookSection): Evidence {
  return record("runbook", null, runbookId, null, `Runbook "${cleanText(title, 150)}", version ${version}: ${cleanText(section, SECTION_LENGTH)}`);
}

/** An empty result is evidence too, and says where it looked. */
export const describeNone = (kind: Evidence["kind"], service: KnownService | null, what: string): Evidence => record(kind, service, null, null, what);
