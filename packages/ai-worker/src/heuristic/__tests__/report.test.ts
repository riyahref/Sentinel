import { reportSchema } from "@sentinel/shared";
import { Facts } from "../../evidence/collect";
import { heuristicReport } from "../report";

const OPENED = new Date("2026-12-25T10:00:00Z");
const ago = (minutes: number) => new Date(OPENED.getTime() - minutes * 60_000);
const shop = { id: "shop", name: "Shop", alias: "SVC1" };
const payments = { id: "payments", name: "Payments", alias: "SVC2" };

function facts(changes: Partial<Facts> = {}): Facts {
  return {
    incident: { id: "i", serviceId: "shop", serviceName: "Shop", openedAt: OPENED, resolvedAt: null, summary: "", ruleId: "r", rule: { type: "consecutive_failures", config: { count: 3 } } },
    services: [shop, payments], range: { from: ago(60), to: ago(-1) }, onset: ago(1), checksEvidence: "E1",
    failures: {}, issues: [], deploys: [], incidents: [], pastCauses: [], runbooks: [], ...changes,
  };
}

const issue = (text: string, isNew = true): Facts["issues"][number] => ({
  id: "x", title: text, culprit: null, status: "open", firstSeenAt: ago(1), regressedAt: null, events: 5, firstInRange: ago(1), lastInRange: OPENED, releases: [],
  service: shop, isNew, text, evidenceId: "E2",
});
const deploy = (minutesBefore: number, service = shop): Facts["deploys"][number] => ({
  id: "d", version: "1.2", commitSha: null, summary: null, deployedAt: ago(minutesBefore), service, evidenceId: "E3",
});
const incident = (minutesBefore: number): Facts["incidents"][number] => ({
  id: "p", serviceId: "payments", serviceName: "Payments", ruleType: "consecutive_failures", openedAt: ago(minutesBefore), resolvedAt: null, service: payments, since: ago(minutesBefore), evidenceId: "E4",
});

const categoryOf = (changes: Partial<Facts>) => {
  const report = heuristicReport(facts(changes));
  expect(reportSchema.parse(report)).toEqual(report);
  // A cause without evidence would be a guess.
  expect(report.categoryEvidence.length > 0).toBe(report.category !== "insufficient_evidence");
  return report.category;
};

describe("each rule", () => {
  it.each(["ENOTFOUND", "EAI_AGAIN", "CERT_HAS_EXPIRED", "DEPTH_ZERO_SELF_SIGNED_CERT", "ERR_TLS_CERT_ALTNAME_INVALID"])("1: checks end in %s", (code) => {
    expect(categoryOf({ failures: { [code]: 3, ETIMEDOUT: 1 } })).toBe("network_or_dns");
  });

  it("1: half of the failed checks are not most of them", () => {
    expect(categoryOf({ failures: { ENOTFOUND: 2, "HTTP 500": 2 } })).toBe("insufficient_evidence");
  });

  it.each([
    'relation "orders" does not exist', "sorry, too many clients already", "deadlock detected", "canceling statement due to statement timeout",
    'duplicate key value violates unique constraint "x"', "ER_LOCK_DEADLOCK: Deadlock found", "SQLITE_BUSY: database is locked",
  ])("2: %s", (message) => {
    expect(categoryOf({ issues: [issue(message)] })).toBe("database");
  });

  it.each(["ENOSPC: no space left on device, write", "EMFILE: too many open files", "JavaScript heap out of memory", "could not extend file: No space left on device"])("3: %s", (message) => {
    expect(categoryOf({ issues: [issue(message)] })).toBe("resource_exhaustion");
  });

  it.each(["Provider answered 401 Unauthorized", "403 Forbidden", 'password authentication failed for user "shop"', "Access denied for user"])("4: %s", (message) => {
    expect(categoryOf({ issues: [issue(message)] })).toBe("config_or_credentials");
  });

  it("4: checks are refused", () => {
    expect(categoryOf({ failures: { "HTTP 401": 3 } })).toBe("config_or_credentials");
  });

  it("5: a dependency failed up to 30 minutes before, or was noticed right after", () => {
    expect([incident(29), incident(32), incident(0)].map((one) => categoryOf({ incidents: [one] }))).toEqual(["dependency_outage", "insufficient_evidence", "dependency_outage"]);
  });

  it("6: a deploy of this service up to 30 minutes before", () => {
    expect([deploy(2), deploy(30), deploy(32), deploy(0), deploy(2, payments)].map((one) => categoryOf({ deploys: [one] }))).toEqual([
      "bad_deploy", "bad_deploy", "insufficient_evidence", "insufficient_evidence", "insufficient_evidence",
    ]);
  });

  it("7: any other new error, but not a known one", () => {
    expect(categoryOf({ issues: [issue("x is not a function")] })).toBe("application_bug");
    expect(categoryOf({ issues: [issue("x is not a function", false)] })).toBe("insufficient_evidence");
    expect(categoryOf({ issues: [issue('relation "orders" does not exist', false)] })).toBe("insufficient_evidence");
  });

  it("8: nothing", () => {
    expect(categoryOf({ failures: { "HTTP 500": 5 } })).toBe("insufficient_evidence");
  });
});

it("tries specific evidence before timing, and names what it passed over", () => {
  const all = { failures: { ENOTFOUND: 3 }, issues: [issue("deadlock detected")], incidents: [incident(1)], deploys: [deploy(2)] };
  const report = heuristicReport(facts(all));
  expect(report.category).toBe("network_or_dns");
  expect(report.alternatives.map(({ category }) => category)).toEqual(["database", "dependency_outage", "bad_deploy"]);
  expect(categoryOf({ ...all, failures: {} })).toBe("database");
  expect(categoryOf({ ...all, failures: {}, issues: [] })).toBe("dependency_outage");
  expect(categoryOf({ deploys: [deploy(2)], issues: [issue("x")] })).toBe("bad_deploy");
});

it("shows what it looked at when it finds no cause", () => {
  const report = heuristicReport(facts({ failures: { "HTTP 500": 5 }, issues: [issue("Known", false)] }));
  expect(report.claims).toEqual([
    { text: "Checks fail: HTTP 500 (5).", evidence: ["E1"] },
    { text: 'An error that was known before is reported: "Known".', evidence: ["E2"] },
  ]);
  expect(report.confidence).toBe("low");
});
