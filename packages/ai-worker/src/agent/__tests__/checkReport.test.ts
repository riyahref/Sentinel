import { Evidence, InvestigationReport } from "@sentinel/shared";
import { EvidenceLedger } from "../../evidence/ledger";
import { checkReport } from "../checkReport";

const ledger = new EvidenceLedger();
const add = (kind: Evidence["kind"], text: string) => ledger.add({ kind, text, serviceId: null, recordId: null, at: null });
const issue = add("issue", "TypeError in checkout");
const deploy = add("deploy", "Version 7");
const disk = add("issue", "ENOSPC: no space left on device");
const runbook = add("runbook", "Go back");
const hidden = add("checks", "collected, but left out of the prompt");
const shown = new Set([issue, deploy, disk, runbook]);

const good: InvestigationReport = {
  category: "bad_deploy", categoryEvidence: [deploy], summary: "Version 7 broke it.", confidence: "high",
  claims: [{ text: "A new error", evidence: [issue] }, { text: "A deploy", evidence: [deploy] }],
  alternatives: [], nextSteps: [{ text: "Go back", runbookEvidence: runbook }], missingEvidence: [],
};
const check = (change: object = {}) => checkReport(JSON.stringify({ ...good, ...change }), ledger, shown);

it("keeps a good report as it is", () => expect(check()).toEqual(good));

it.each([
  ["text", "I think it was the deploy"], ["cut off JSON", JSON.stringify(good).slice(0, -5)], ["null", "null"], ["a list", "[]"],
  ["another category", JSON.stringify({ ...good, category: "traffic_spike" })], ["an empty summary", JSON.stringify({ ...good, summary: " " })],
  ["a missing field", JSON.stringify({ ...good, claims: undefined })], ["a text that is too long", JSON.stringify({ ...good, summary: "x".repeat(801) })],
])("returns nothing for %s", (_name, answer) => expect(checkReport(answer, ledger, shown)).toBeNull());

it("removes evidence that was never shown, and claims without any", () => {
  const checked = check({
    categoryEvidence: [deploy, "E99", deploy],
    claims: [{ text: "Invented", evidence: ["E99"] }, { text: "None", evidence: [] }, { text: "Left out", evidence: [hidden] }, { text: "Real", evidence: [issue, "E50"] }],
    nextSteps: [{ text: "a", runbookEvidence: "E99" }, { text: "b", runbookEvidence: issue }],
  });
  expect(checked).toMatchObject({ categoryEvidence: [deploy], claims: [{ text: "Real", evidence: [issue] }], nextSteps: [{ runbookEvidence: null }, { runbookEvidence: null }] });
});

it.each([
  ["no claim is left", { claims: [{ text: "x", evidence: ["E99"] }] }],
  ["the category has no evidence", { categoryEvidence: ["E99"] }],
  ["no error says that a resource ran out", { category: "resource_exhaustion", categoryEvidence: [issue, deploy] }],
])("becomes insufficient_evidence when %s", (_name, change) => {
  expect(check(change)).toMatchObject({ category: "insufficient_evidence", categoryEvidence: [], confidence: "low", summary: "The evidence that Sentinel has doesn't explain this incident." });
});

it("accepts an exhausted resource that an error names", () => {
  expect(check({ category: "resource_exhaustion", categoryEvidence: [disk] })?.category).toBe("resource_exhaustion");
});

it("needs two kinds of evidence for high confidence", () => {
  expect(check({ categoryEvidence: [deploy], claims: [{ text: "x", evidence: [deploy] }] })?.confidence).toBe("medium");
});

it("accepts that there is not enough evidence, without any citation", () => {
  expect(check({ category: "insufficient_evidence", categoryEvidence: [], claims: [], confidence: "high" })).toMatchObject({ category: "insufficient_evidence", confidence: "low", summary: good.summary });
});

it("cleans the text of the model too", () => {
  expect(check({ summary: "Write to a@b.example \u202E now" })?.summary).toBe("Write to [email]   now");
});
