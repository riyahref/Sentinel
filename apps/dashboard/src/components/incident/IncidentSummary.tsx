import React from "react";
import Link from "next/link";
import { IncidentState } from "@/components/ui/Status";
import { Duration } from "@/components/ui/Time";
import { IncidentDetail } from "@/lib/api";
import { formatMoment, plural } from "@/lib/format";
import { describeRule, whatHappened } from "@/lib/rules";

/** What happened, since when, and whether somebody takes care of it. */
export function IncidentHeader({ incident, action }: { incident: IncidentDetail; action: React.ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div className="min-w-0 flex-1 basis-80">
        <IncidentState incident={incident} />
        <h1 className="mt-1.5 break-words text-[26px] font-semibold leading-tight tracking-tight sm:text-[30px]">
          {incident.service_name}: {incident.rule ? describeRule(incident.rule.type, incident.rule.config) : whatHappened(incident.summary)}
        </h1>
        <p className="mt-1.5 text-muted">
          {incident.resolved_at ? "Lasted " : "Going on for "}
          <strong className="font-semibold text-ink">
            <Duration from={incident.opened_at} to={incident.resolved_at} />
          </strong>
          , {incident.resolved_at ? "from" : "since"} {formatMoment(incident.opened_at)}
        </p>
      </div>
      {action}
    </header>
  );
}

const Fact = ({ name, children }: { name: string; children: React.ReactNode }) => (
  <div>
    <dt className="text-[13px] text-muted">{name}</dt>
    <dd className="break-words text-sm font-medium first-letter:uppercase">{children}</dd>
  </div>
);

export function IncidentFacts({ incident }: { incident: IncidentDetail }) {
  const { rule } = incident;
  return (
    <section aria-label="Facts">
      <h2 className="sr-only">Facts</h2>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-4 lg:grid-cols-1">
        <Fact name="Service">
          <Link href={`/services/${incident.service_id}`} className="link">
            {incident.service_name}
          </Link>
        </Fact>
        <Fact name="Alert rule">{rule ? describeRule(rule.type, rule.config) : whatHappened(incident.summary)}</Fact>
        <Fact name="Started">{formatMoment(incident.opened_at)}</Fact>
        <Fact name={incident.resolved_at ? "Resolved" : "Resolves by itself"}>
          {incident.resolved_at
            ? formatMoment(incident.resolved_at)
            : rule
              ? `After ${rule.type === "error_rate_threshold" ? `${plural(rule.recoveryCount, "look")} without too many errors` : plural(rule.recoveryCount, "good check")}${rule.recoveryCount > 1 ? " in a row" : ""}`
              : "When the service recovers"}
        </Fact>
        <Fact name="Incident ID">
          <code className="break-all font-mono text-xs font-normal text-muted">{incident.id}</code>
        </Fact>
      </dl>
    </section>
  );
}
