import React from "react";
import { ReportText } from "@/components/incident/Report";
import { UptimeStrip } from "@/components/overview/UptimeStrip";
import { StatusIcon, Tone, TONE_TEXT } from "@/components/ui/Status";
import { DailyCounts, InvestigationDetail, Report } from "@/lib/api";

/** Parts of the real screens, with invented data. Nothing here comes from the API. */
function Example({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-lg border border-line bg-surface">
      <p className="flex justify-between gap-4 border-b border-line px-4 py-2 text-[13px] text-muted">
        <span>{title}</span>
        <span>Example data</span>
      </p>
      {children}
    </div>
  );
}

const DAY_CHECKS = 2880;
const DAYS = 30;
/** `failed` holds the failed checks of some days, `since` the first day with data. */
const history = (failed: Record<number, number>, since = 0): DailyCounts => {
  const total = Array.from({ length: DAYS }, (_, n) => (n < since ? 0 : DAY_CHECKS));
  return { total, ok: total.map((checks, n) => checks - (failed[n] ?? 0)) };
};
const SERVICES: Array<{ name: string; tone: Tone; state: string; counts: DailyCounts }> = [
  { name: "Checkout", tone: "bad", state: "Down · 4 min", counts: history({ 11: 64, 29: 420 }) },
  { name: "Accounts", tone: "ok", state: "Working", counts: history({ 6: 310 }) },
  { name: "Search", tone: "ok", state: "Working", counts: history({ 19: 22 }) },
  { name: "Reports", tone: "ok", state: "Working", counts: history({}, 17) },
];

export function ServicesExample() {
  const from = new Date(Date.now() - (DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
  return (
    <Example title="Services, last 30 days">
      <ul className="divide-y divide-line">
        {SERVICES.map(({ name, tone, state, counts }) => (
          <li key={name} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
            <StatusIcon tone={tone} />
            <span className="min-w-0 flex-1 basis-32 text-sm leading-5">
              <span className="block font-medium">{name}</span>
              <span className={`block text-[13px] ${tone === "ok" ? "text-muted" : TONE_TEXT[tone]}`}>{state}</span>
            </span>
            <UptimeStrip name={name} from={from} counts={counts} pitch={7} />
          </li>
        ))}
      </ul>
    </Example>
  );
}

const ISSUES = [
  { title: "DatabaseError: remaining connection slots are reserved", place: "openConnection (src/db/pool.ts)", events: "1,284", state: "New", tone: "bad" as const },
  { title: "TypeError: Cannot read properties of undefined (reading 'total')", place: "sumCart (src/cart.ts)", events: "37", state: "Back again", tone: "warn" as const },
  { title: "TimeoutError: The payment provider did not answer", place: "charge (src/payments.ts)", events: "6", state: "Resolved", tone: "ok" as const },
];

export function IssuesExample() {
  return (
    <Example title="Errors of Checkout">
      <ul className="divide-y divide-line">
        {ISSUES.map(({ title, place, events, state, tone }) => (
          <li key={title} className="px-4 py-3 text-sm">
            <p className="break-words font-medium leading-5">{title}</p>
            <p className="mt-0.5 break-all font-mono text-xs text-muted">{place}</p>
            <p className="mt-1.5 flex items-center gap-4 text-[13px]">
              <span className={`flex items-center gap-1.5 ${TONE_TEXT[tone]}`}>
                <StatusIcon tone={tone} className="h-3.5 w-3.5" />
                {state}
              </span>
              <span className="text-muted">{events} events</span>
            </p>
          </li>
        ))}
      </ul>
    </Example>
  );
}

const EVIDENCE: InvestigationDetail["evidence"] = {
  E1: { kind: "issue", text: "DatabaseError: remaining connection slots are reserved. First seen 3 min before the incident opened, 1,284 events." },
  E2: { kind: "deploy", text: "Version 4.12.0 was deployed 7 min before the first failed check." },
};
const REPORT: Report = {
  category: "database",
  categoryEvidence: ["E1"],
  confidence: "medium",
  summary: "A new error comes from the database, and it began right after a deploy.",
  claims: [
    { text: "A new error says that the database accepts no more connections.", evidence: ["E1"] },
    { text: "Version 4.12.0 was deployed 7 min before the problem began.", evidence: ["E2"] },
  ],
  nextSteps: [{ text: "Look at the open connections of the database.", runbookEvidence: null }],
  alternatives: [],
  missingEvidence: [],
};

export function ReportExample() {
  return (
    <Example title="Incident: Checkout is down">
      <div className="p-4 sm:p-5">
        <ReportText report={REPORT} evidence={EVIDENCE} />
      </div>
    </Example>
  );
}
