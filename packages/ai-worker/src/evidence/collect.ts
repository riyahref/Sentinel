import { Queryable } from "@sentinel/platform";
import {
  KnownService, describeChecks, describeDeploy, describeIncident, describeIssue, describeNone, describePastCause, describeRunbook, range,
} from "./describe";
import { EvidenceLedger } from "./ledger";
import * as queries from "./queries";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** How far the bundle looks back from the opening of the incident. */
const LOOKBACK_MS = 60 * MINUTE;
const DEPLOY_LOOKBACK_MS = 7 * DAY;
/** An error this long before the incident can still be its beginning. */
const NEW_WITHIN_MS = 10 * MINUTE;

const cited = <T extends object>(fact: T, evidenceId: string) => ({ ...fact, evidenceId });
export type Cited<T> = T & { evidenceId: string };

export interface Facts {
  incident: queries.IncidentFacts;
  /** The incident's service first. No other service can be read in this run. */
  services: KnownService[];
  range: queries.TimeRange;
  /** When the problem began, which is before the rule noticed it. */
  onset: Date;
  checksEvidence: string;
  failures: Record<string, number>;
  issues: Cited<queries.IssueFacts & { service: KnownService; isNew: boolean; text: string }>[];
  deploys: Cited<queries.DeployFacts & { service: KnownService }>[];
  /** Of the dependencies, with the beginning of their failed checks. */
  incidents: Cited<queries.RelatedIncident & { service: KnownService; since: Date }>[];
  pastCauses: Cited<queries.PastCause>[];
  runbooks: Cited<queries.RunbookSection>[];
}

/**
 * Reads the evidence that every investigation starts with, and gives each piece an ID. The heuristic report
 * and the model both work from it.
 */
export async function collectFacts(db: Queryable, incidentId: string, ledger: EvidenceLedger, now = new Date()): Promise<Facts | null> {
  const incident = await queries.getIncident(db, incidentId);
  if (!incident) return null;
  const { serviceId, openedAt } = incident;
  const service: KnownService = { id: serviceId, name: incident.serviceName, alias: "SVC1" };
  const dependencies = (await queries.listDependencies(db, serviceId)).map(({ id, name }, n): KnownService => ({ id, name, alias: `SVC${n + 2}` }));
  const nameOf = new Map([service, ...dependencies].map((known) => [known.id, known]));
  const searched = { from: new Date(openedAt.getTime() - LOOKBACK_MS), to: now };

  const buckets = await queries.getCheckBuckets(db, serviceId, searched);
  const failingSince = await queries.getFailingSince(db, serviceId, openedAt);
  const checksEvidence = ledger.add(describeChecks(service, buckets, searched, failingSince));

  const found = await queries.getIssues(db, serviceId, searched, 5);
  const isNew = ({ firstSeenAt, regressedAt }: queries.IssueFacts) => [firstSeenAt, regressedAt].some((at) => at !== null && at.getTime() >= openedAt.getTime() - NEW_WITHIN_MS);
  const issues: Facts["issues"] = [];
  for (const [n, issue] of found.entries()) {
    // A sample of the first ones is enough to begin with. The model can ask for the others.
    const detail = n < 3 ? await queries.getIssueDetail(db, issue.id, [serviceId]) : null;
    const text = [issue.title, detail?.sample?.message, detail?.sample?.stackTrace].filter(Boolean).join("\n");
    issues.push(cited({ ...issue, service, isNew: isNew(issue), text }, ledger.add(describeIssue(service, issue, searched, detail))));
  }
  if (issues.length === 0) ledger.add(describeNone("issue", service, `SVC1 reported no errors from ${range(searched)}. It may not report errors to Sentinel at all.`));

  const begins = [failingSince, ...issues.filter((issue) => issue.isNew).map((issue) => issue.firstInRange)].filter((at): at is Date => at !== null && at <= openedAt);
  const onset = new Date(Math.min(openedAt.getTime(), ...begins.map((at) => at.getTime())));

  const deployRange = { from: new Date(openedAt.getTime() - DEPLOY_LOOKBACK_MS), to: now };
  const deploys: Facts["deploys"] = [];
  for (const known of [service, ...dependencies]) {
    for (const deploy of await queries.getDeploys(db, known.id, deployRange, known === service ? 3 : 1)) {
      deploys.push(cited({ ...deploy, service: known }, ledger.add(describeDeploy(known, deploy, onset))));
    }
  }
  if (deploys.length === 0) {
    ledger.add(describeNone("deploy", null, `No deploy of ${[...nameOf.values()].map(({ alias }) => alias).join(", ")} was reported from ${range(deployRange)}.`));
  }

  const incidents: Facts["incidents"] = [];
  if (dependencies.length > 0) {
    const ids = dependencies.map(({ id }) => id);
    for (const related of await queries.getIncidentsOf(db, ids, searched, 5)) {
      const known = nameOf.get(related.serviceId)!;
      const since = (await queries.getFailingSince(db, related.serviceId, related.openedAt)) ?? related.openedAt;
      incidents.push(cited({ ...related, service: known, since }, ledger.add(describeIncident(known, related, onset))));
    }
    if (incidents.length === 0) ledger.add(describeNone("incident", null, `None of the services that SVC1 depends on had an incident from ${range(searched)}.`));
  }

  const pastCauses = (await queries.getPastCauses(db, incident, 2)).map((past) => cited(past, ledger.add(describePastCause(service, past))));
  const words = [...issues.slice(0, 2).map(({ title }) => title), incident.serviceName, ...dependencies.map(({ name }) => name)].join(" ").slice(0, 500);
  const runbooks = (await queries.searchRunbooks(db, words, serviceId, incident.rule?.type ?? null, 2)).map((section) => cited(section, ledger.add(describeRunbook(section))));

  const failures: Record<string, number> = {};
  for (const bucket of buckets) for (const [failure, n] of Object.entries(bucket.failures)) failures[failure] = (failures[failure] ?? 0) + n;

  return { incident, services: [service, ...dependencies], range: searched, onset, checksEvidence, failures, issues, deploys, incidents, pastCauses, runbooks };
}
