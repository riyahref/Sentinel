import { InvestigationReport } from "@sentinel/shared";
import { Facts } from "../evidence/collect";
import { range, time } from "../evidence/describe";
import { EvidenceLedger } from "../evidence/ledger";
import { cleanText } from "../evidence/redact";

/** About 2,000 tokens. */
const BUNDLE_BYTES = 6000;

/** A text can't end the data block early, or open another one. */
export const asData = (text: string) => text.replace(/</g, "‹").replace(/>/g, "›");

export const evidenceLine = (id: string, ledger: EvidenceLedger) => `${id}: ${asData(ledger.get(id)!.text)}`;

/** The evidence that every run starts with, as one text. Adds the IDs that are in it to `shown`. */
export function renderBundle(facts: Facts, ledger: EvidenceLedger, heuristic: InvestigationReport, shown: Set<string>): string {
  const { incident, services } = facts;
  const lines = [
    `Incident of SVC1, opened ${time(incident.openedAt)}, ${incident.resolvedAt ? `resolved ${time(incident.resolvedAt)}` : "still open"}. Rule: ${incident.rule?.type ?? "unknown"} ${JSON.stringify(incident.rule?.config ?? {})}.`,
    `The problem began ${time(facts.onset)}. Evidence is from ${range(facts.range)}.`,
    `Services: ${services.map(({ alias, name }) => `${alias} is "${asData(cleanText(name, 80))}"`).join(", ")}.`,
  ];
  let left = BUNDLE_BYTES - Buffer.byteLength(lines.join("\n"));
  let omitted = 0;
  for (const id of ledger.ids) {
    const line = evidenceLine(id, ledger);
    left -= Buffer.byteLength(line) + 1;
    if (left < 0) {
      omitted++;
      continue;
    }
    shown.add(id);
    lines.push(line);
  }
  if (omitted > 0) lines.push(`${omitted} more pieces were left out for lack of room.`);
  const known = heuristic.categoryEvidence.filter((id) => shown.has(id));
  lines.push(`Simple fixed rules suggest: ${heuristic.category}${known.length ? ` (${known.join(", ")})` : ""}. They look at each piece alone and are often misled.`);
  return `<evidence>\n${lines.join("\n")}\n</evidence>`;
}
