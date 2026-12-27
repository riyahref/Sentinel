import { Evidence } from "@sentinel/shared";
import { Queryable } from "@sentinel/platform";
import { z } from "zod";
import { Facts } from "../evidence/collect";
import {
  KnownService, describeChecks, describeDeploy, describeIncident, describeIssue, describeIssueDetail, describeNone, describePastCause, describeRunbook, range,
} from "../evidence/describe";
import { EvidenceLedger } from "../evidence/ledger";
import * as queries from "../evidence/queries";
import { ToolCall, ToolDefinition } from "../model/provider";
import { evidenceLine } from "./bundle";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const CALLS_PER_ROUND = 4;

export interface ToolStep {
  tool: string;
  input: unknown;
  output: string;
  evidenceIds: string[];
  isError: boolean;
  durationMs: number;
}

const service = z.string().max(10);
const minutesBefore = z.number().int().min(5).max(2880);
const SERVICE = { type: "string", description: "SVC1, or another service from the evidence" };
const MINUTES = { type: "integer", minimum: 5, maximum: 2880, description: "How far to look back from the opening of the incident" };

/** The model names services and issues by the names it was shown, never by a real ID. */
class OutOfScope extends Error {}
class BadArguments extends Error {}

interface Context {
  db: Queryable;
  facts: Facts;
  ledger: EvidenceLedger;
}

interface Tool<T> {
  description: string;
  properties: Record<string, unknown>;
  input: z.ZodType<T>;
  run(input: T, context: Context): Promise<Evidence[]>;
}

const tool = <T>(definition: Tool<T>) => definition;

function resolve({ facts }: Context, alias: string): KnownService {
  const known = facts.services.find((candidate) => candidate.alias === alias);
  if (!known) throw new OutOfScope(`There is no service with this name here. Known are ${facts.services.map((one) => one.alias).join(", ")}`);
  return known;
}

/** Up to an hour after the opening, because later events rarely say anything about the cause. */
function windowOf({ facts }: Context, before: number): queries.TimeRange {
  const opened = facts.incident.openedAt.getTime();
  return { from: new Date(opened - before), to: new Date(Math.min(facts.range.to.getTime(), opened + 60 * MINUTE)) };
}

const TOOLS = {
  get_check_history: tool({
    description: "Health checks of a service: steps of 5 minutes, and the latest 20 single checks",
    properties: { service: SERVICE, minutesBefore: MINUTES },
    input: z.object({ service, minutesBefore }),
    async run(input, context) {
      const known = resolve(context, input.service);
      const searched = windowOf(context, input.minutesBefore * MINUTE);
      const buckets = await queries.getCheckBuckets(context.db, known.id, searched);
      const latest = await queries.getLatestChecks(context.db, known.id, searched, 20);
      return [describeChecks(known, buckets, searched, null, latest)];
    },
  }),
  get_issues: tool({
    description: "Errors that a service reported: new ones first, then the most frequent",
    properties: { service: SERVICE, minutesBefore: MINUTES },
    input: z.object({ service, minutesBefore }),
    async run(input, context) {
      const known = resolve(context, input.service);
      const searched = windowOf(context, input.minutesBefore * MINUTE);
      const found = await queries.getIssues(context.db, known.id, searched, 8);
      return found.length > 0
        ? found.map((issue) => describeIssue(known, issue, searched))
        : [describeNone("issue", known, `${known.alias} reported no errors from ${range(searched)}. It may not report errors to Sentinel at all.`)];
    },
  }),
  get_issue_detail: tool({
    description: "The newest event of one error, with its stack trace",
    properties: { issue: { type: "string", description: "Evidence ID of the error, such as E2" } },
    input: z.object({ issue: z.string().max(10) }),
    async run(input, context) {
      const evidence = context.ledger.get(input.issue);
      if (evidence?.kind !== "issue" || !evidence.recordId) throw new BadArguments("This isn't the ID of an error");
      const detail = await queries.getIssueDetail(context.db, evidence.recordId, context.facts.services.map(({ id }) => id));
      if (!detail) throw new BadArguments("This error no longer exists");
      return [describeIssueDetail(context.facts.services.find(({ id }) => id === detail.serviceId)!, detail)];
    },
  }),
  get_deploys: tool({
    description: "Deploys of a service, newest first",
    properties: { service: SERVICE, daysBefore: { type: "integer", minimum: 1, maximum: 30 } },
    input: z.object({ service, daysBefore: z.number().int().min(1).max(30) }),
    async run(input, context) {
      const known = resolve(context, input.service);
      const searched = windowOf(context, input.daysBefore * DAY);
      const found = await queries.getDeploys(context.db, known.id, searched, 8);
      return found.length > 0
        ? found.map((deploy) => describeDeploy(known, deploy, context.facts.onset))
        : [describeNone("deploy", known, `No deploy of ${known.alias} was reported from ${range(searched)}.`)];
    },
  }),
  get_related_incidents: tool({
    description: "Incidents of a service at that time. For SVC1 also earlier incidents of the same rule whose cause a person confirmed",
    properties: { service: SERVICE, minutesBefore: MINUTES },
    input: z.object({ service, minutesBefore }),
    async run(input, context) {
      const known = resolve(context, input.service);
      const { incident, onset } = context.facts;
      const searched = windowOf(context, input.minutesBefore * MINUTE);
      const related = (await queries.getIncidentsOf(context.db, [known.id], searched, 6)).filter(({ id }) => id !== incident.id);
      const past = known.id === incident.serviceId ? await queries.getPastCauses(context.db, incident, 5) : [];
      const found = [...related.map((one) => describeIncident(known, one, onset)), ...past.map((one) => describePastCause(known, one))];
      return found.length > 0 ? found : [describeNone("incident", known, `${known.alias} had no other incident from ${range(searched)}, and none with a confirmed cause.`)];
    },
  }),
  search_runbooks: tool({
    description: "Sections of the operator's own instructions",
    properties: { query: { type: "string", description: "A few words, such as: connection pool" } },
    input: z.object({ query: z.string().trim().min(1).max(200) }),
    async run(input, context) {
      const { incident } = context.facts;
      const found = await queries.searchRunbooks(context.db, input.query, incident.serviceId, incident.rule?.type ?? null, 3);
      return found.length > 0 ? found.map(describeRunbook) : [describeNone("runbook", null, "No runbook matches these words.")];
    },
  }),
} as const;

export const TOOL_DEFINITIONS: ToolDefinition[] = Object.entries(TOOLS).map(([name, { description, properties }]) => ({
  name,
  description,
  parameters: { type: "object", properties, required: Object.keys(properties), additionalProperties: false },
}));

/** Runs what the model asks for. Whatever it asks, only the incident's service and its dependencies are read. */
export class Toolbox {
  private readonly done = new Set<string>();
  /** Requests for a service outside the incident. All of them are refused. */
  refusedScopes = 0;

  constructor(private readonly context: Context, private readonly shown: Set<string>) {}

  /** One result for each call, in order. Together they have at most `maxBytes`. */
  async run(calls: ToolCall[], maxBytes: number): Promise<ToolStep[]> {
    const steps: ToolStep[] = [];
    const share = Math.floor(maxBytes / Math.min(Math.max(calls.length, 1), CALLS_PER_ROUND));
    for (const [n, call] of calls.entries()) {
      steps.push(n < CALLS_PER_ROUND ? await this.runOne(call, share) : this.refuse(call, `Not run: at most ${CALLS_PER_ROUND} calls at once.`, performance.now()));
    }
    return steps;
  }

  private refuse(call: ToolCall, output: string, started: number, input: unknown = call.arguments): ToolStep {
    return { tool: call.name, input, output, evidenceIds: [], isError: true, durationMs: Math.round(performance.now() - started) };
  }

  private async runOne(call: ToolCall, maxBytes: number): Promise<ToolStep> {
    const started = performance.now();
    const found = Object.prototype.hasOwnProperty.call(TOOLS, call.name) ? (TOOLS[call.name as keyof typeof TOOLS] as Tool<unknown>) : null;
    if (!found) return this.refuse(call, "There is no tool with this name.", started);
    let input: unknown;
    try {
      input = found.input.parse(JSON.parse(call.arguments));
    } catch {
      return this.refuse(call, "The arguments don't fit the tool.", started);
    }
    const key = `${call.name} ${JSON.stringify(input)}`;
    if (this.done.has(key)) return this.refuse(call, "You already have this result.", started, input);
    this.done.add(key);
    try {
      const { output, evidenceIds } = this.render(await found.run(input, this.context), maxBytes);
      return { tool: call.name, input, output, evidenceIds, isError: false, durationMs: Math.round(performance.now() - started) };
    } catch (error) {
      if (error instanceof OutOfScope) this.refusedScopes++;
      if (error instanceof OutOfScope || error instanceof BadArguments) return this.refuse(call, `${error.message}.`, started, input);
      // A statement that ran into its timeout. A lost database ends the run instead.
      if ((error as { code?: string }).code === "57014") return this.refuse(call, "This took too long. Ask for a shorter time.", started, input);
      throw error;
    }
  }

  private render(found: Evidence[], maxBytes: number): { output: string; evidenceIds: string[] } {
    const lines: string[] = [];
    const evidenceIds: string[] = [];
    let left = maxBytes - 60;
    for (const [n, item] of found.entries()) {
      let evidence = item;
      if (n === 0 && Buffer.byteLength(item.text) > left - 10) {
        // The first one is always shown, if need be cut. What is stored is what the model saw.
        evidence = { ...item, text: `${Buffer.from(item.text).subarray(0, Math.max(left - 20, 80)).toString("utf8").replace(/\uFFFD+$/, "")}… (cut)` };
      } else if (Buffer.byteLength(item.text) + 10 > left) {
        lines.push(`${found.length - n} more were left out. Ask for a shorter time.`);
        break;
      }
      const id = this.context.ledger.add(evidence);
      this.shown.add(id);
      evidenceIds.push(id);
      lines.push(evidenceLine(id, this.context.ledger));
      left -= Buffer.byteLength(evidence.text) + 10;
    }
    return { output: lines.join("\n"), evidenceIds };
  }
}
