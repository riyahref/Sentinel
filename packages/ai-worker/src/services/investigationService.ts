import { Evidence, INVESTIGATION_CHANGED_CHANNEL, InvestigationChange, InvestigationReport } from "@sentinel/shared";
import {
  AiLimits, Counter, INVESTIGATIONS_QUEUE, Job, JobOutcome, JobRunner, JobRunnerOptions, MODEL_RUNS_QUEUE, NOTIFICATIONS_QUEUE, NOTIFICATION_CHANNELS,
  Queryable, SettledJob, addIncidentEvent, describeError, enqueueJob, hasRoomForRun, isTransientDatabaseError, withTransaction,
} from "@sentinel/platform";
import type { Pool } from "pg";
import type { Logger } from "pino";
import { z } from "zod";
import { Limiter, investigate } from "../agent/investigate";
import { databaseLimiter } from "../agent/limiter";
import { ToolStep } from "../agent/tools";
import { Facts, collectFacts } from "../evidence/collect";
import { withNames } from "../evidence/describe";
import { EvidenceLedger } from "../evidence/ledger";
import { cleanText } from "../evidence/redact";
import { heuristicReport } from "../heuristic/report";
import { ModelProvider } from "../model/provider";
import { PROMPT_VERSION } from "../prompts/investigate/v1";
import * as repository from "../repositories/investigationsRepository";

const COOLDOWN_MINUTES = 30;
/** The first one, and one more after a crash. */
const MODEL_ATTEMPTS = 2;

const investigations = new Counter({ name: "sentinel_investigations_total", help: "Finished investigations", labelNames: ["status", "reason"] });
const modelRequests = new Counter({ name: "sentinel_model_requests_total", help: "Requests to the model" });
const modelTokens = new Counter({ name: "sentinel_model_tokens_total", help: "Tokens that count towards the limits" });

const payloadSchema = z.union([z.object({ investigationId: z.guid() }), z.object({ incidentId: z.guid() })]);

export interface InvestigatorOptions {
  /** Restricted to reading evidence. */
  readPool: Pool;
  writePool: Pool;
  /** Null without AI_ENABLED or without a key. Fixed rules work either way. */
  provider: ModelProvider | null;
  /** Why there is no provider. */
  disabledReason?: "ai_disabled" | "no_key";
  limits: AiLimits;
  logger: Logger;
  publish(change: InvestigationChange): void;
  runner?: Partial<Pick<JobRunnerOptions, "pollMs" | "leaseMs" | "retryDelayMs">>;
  wallTimeMs?: number;
}

function reportWithNames(report: InvestigationReport, { services }: Facts): InvestigationReport {
  const named = (text: string) => withNames(text, services);
  return {
    ...report,
    summary: named(report.summary),
    claims: report.claims.map((claim) => ({ ...claim, text: named(claim.text) })),
    alternatives: report.alternatives.map((other) => ({ ...other, whyLessLikely: named(other.whyLessLikely) })),
    nextSteps: report.nextSteps.map((step) => ({ ...step, text: named(step.text) })),
    missingEvidence: report.missingEvidence.map(named),
  };
}

/** Everything the reports cite, as short redacted copies. */
export function citedEvidence(ledger: EvidenceLedger, facts: Facts, ...reports: InvestigationReport[]): Record<string, Evidence> {
  const ids = reports.flatMap((report) => [
    ...report.categoryEvidence,
    ...report.claims.flatMap((claim) => claim.evidence),
    ...report.nextSteps.flatMap(({ runbookEvidence }) => runbookEvidence ?? []),
  ]);
  return Object.fromEntries(Object.entries(ledger.pick(ids)).map(([id, evidence]) => [id, { ...evidence, text: withNames(evidence.text, facts.services) }]));
}

const cleanStep = (step: ToolStep): ToolStep => ({
  ...step,
  tool: cleanText(step.tool, 60),
  // The model wrote this, so it can hold anything.
  input: typeof step.input === "string" ? cleanText(step.input, 500) : JSON.parse(cleanText(JSON.stringify(step.input), 5000)),
});

class Investigator {
  constructor(private readonly options: InvestigatorOptions) {}

  /** The first queue: fixed rules for every incident, then the decision whether a model looks at it too. */
  async start(job: Job): Promise<JobOutcome> {
    const payload = payloadSchema.safeParse(job.payload);
    if (!payload.success) return { status: "failed", error: "Unknown kind of investigation" };
    const { readPool, writePool } = this.options;
    const id = "investigationId" in payload.data ? payload.data.investigationId : await repository.createForIncident(writePool, payload.data.incidentId, job.id);
    const run = id && (await repository.findActive(writePool, id));
    // An attempt means that the second queue has it already.
    if (!run || run.attempt > 0) return { status: "done" };

    const ledger = new EvidenceLedger();
    const facts = await collectFacts(readPool, run.incidentId, ledger);
    if (!facts) return { status: "done" };
    const heuristic = heuristicReport(facts);
    await repository.saveHeuristic(writePool, run.id, reportWithNames(heuristic, facts), citedEvidence(ledger, facts, heuristic));

    const refusal = await this.refusal(run);
    if (refusal) {
      await this.finish(run, run.attempt, refusal);
    } else {
      await enqueueJob(writePool, { queue: MODEL_RUNS_QUEUE, payload: { investigationId: run.id }, dedupeKey: `investigation:${run.id}` });
      this.announce(run, "queued");
    }
    return { status: "done" };
  }

  private async refusal(run: repository.Investigation): Promise<repository.Result | null> {
    const { provider, disabledReason = "ai_disabled", writePool, limits } = this.options;
    if (!run.aiEnabled) return { status: "skipped", reason: "ai_disabled" };
    if (!provider) return { status: "skipped", reason: disabledReason };
    if (run.trigger === "auto") {
      if (!run.isOpen) return { status: "skipped", reason: "resolved" };
      if (await repository.hasRecentAutoRun(writePool, run.id, run.serviceId, COOLDOWN_MINUTES)) return { status: "skipped", reason: "cooling_down" };
    }
    return (await hasRoomForRun(writePool, limits)) ? null : { status: "fallback", reason: "daily_limit" };
  }

  /** The second queue: one run with the model. */
  async runModel(job: Job, signal: AbortSignal): Promise<JobOutcome> {
    const payload = payloadSchema.safeParse(job.payload);
    if (!payload.success || !("investigationId" in payload.data)) return { status: "failed", error: "Unknown kind of investigation" };
    const { readPool, writePool, provider, logger, wallTimeMs } = this.options;
    const run = await repository.findActive(writePool, payload.data.investigationId);
    if (!run) return { status: "done" };
    if (!provider || !run.aiEnabled) {
      // Switched off while it waited.
      await this.finish(run, run.attempt, { status: "skipped", reason: "ai_disabled" });
      return { status: "done" };
    }
    if (run.attempt >= MODEL_ATTEMPTS) {
      await this.finish(run, run.attempt, { status: "fallback", reason: "crashed" });
      return { status: "done" };
    }
    const begun = await repository.begin(writePool, run.id, job.id, provider.model, PROMPT_VERSION);
    if (!begun) return { status: "done" };
    this.announce(run, "running");

    try {
      const ledger = new EvidenceLedger();
      const facts = await collectFacts(readPool, run.incidentId, ledger);
      if (!facts) return { status: "done" };
      const heuristic = heuristicReport(facts);
      let seq = 0;
      const { outcome, refusedScopes } = await investigate({
        db: readPool, provider, facts, ledger, heuristic, signal, wallTimeMs,
        limiter: this.limiterFor(run.id),
        startedAt: begun.startedAt.getTime(),
        onStep: (step) => repository.addStep(writePool, run.id, begun.attempt, ++seq, cleanStep(step)),
      });
      if (refusedScopes > 0) logger.warn({ investigationId: run.id, refusedScopes }, "The model asked for services outside the incident, and was refused");
      if (outcome.status === "completed") {
        await this.finish(run, begun.attempt, {
          status: "completed", reason: null, report: reportWithNames(outcome.report, facts), heuristic: reportWithNames(heuristic, facts),
          evidence: citedEvidence(ledger, facts, outcome.report, heuristic),
        });
      } else {
        if (outcome.reason === "provider_rejected") logger.error({ investigationId: run.id }, "The model's provider refused the request. Check GROQ_API_KEY and GROQ_MODEL");
        await this.finish(run, begun.attempt, { status: "fallback", reason: outcome.reason });
      }
    } catch (error) {
      // Stopping: the next process goes on with what is left of the limits.
      if (signal.aborted) return { status: "postponed", delayMs: 0 };
      if (isTransientDatabaseError(error)) throw error;
      logger.error({ investigationId: run.id, error: describeError(error) }, "An investigation failed");
      await this.finish(run, begun.attempt, { status: "fallback", reason: "internal_error" });
    }
    return { status: "done" };
  }

  private limiterFor(id: string): Limiter {
    const { writePool, limits } = this.options;
    return databaseLimiter(writePool, id, limits, async (db, usage, counted) => {
      await repository.addUsage(db, id, usage);
      modelRequests.inc();
      modelTokens.inc(counted);
    });
  }

  private async finish(run: repository.Investigation, attempt: number, result: repository.Result): Promise<void> {
    const { writePool, logger } = this.options;
    const isStored = await withTransaction(writePool, async (db) => {
      if (!(await repository.finish(db, run.id, attempt, result))) return false;
      const { report } = result;
      if (report) {
        await addIncidentEvent(db, run.incidentId, "investigated", { category: report.category, confidence: report.confidence }, { type: "ai" });
        if (report.confidence !== "low") await this.notify(db, run);
      }
      return true;
    });
    if (!isStored) {
      logger.warn({ investigationId: run.id }, "Another process took over this investigation, so its result was dropped");
      return;
    }
    investigations.inc({ status: result.status, reason: result.reason ?? "none" });
    this.announce(run, result.status);
  }

  private async notify(db: Queryable, { id, incidentId }: repository.Investigation): Promise<void> {
    for (const channel of NOTIFICATION_CHANNELS) {
      await enqueueJob(db, { queue: NOTIFICATIONS_QUEUE, payload: { event: "investigated", channel, incidentId, investigationId: id }, dedupeKey: `investigation:${id}:${channel}` });
    }
  }

  private announce({ id, incidentId }: { id: string; incidentId: string }, status: string): void {
    this.options.publish({ investigationId: id, incidentId, status: status as InvestigationChange["status"] });
  }

  /** A job that was given up must not leave its investigation active, or no other one could start. */
  async settled(db: Queryable, job: Job, { status }: SettledJob): Promise<void> {
    if (status !== "dead") return;
    const id = typeof job.payload.investigationId === "string" ? job.payload.investigationId : null;
    const run = await repository.giveUp(db, job.id, id);
    if (run) {
      investigations.inc({ status: run.status, reason: "internal_error" });
      this.announce(run, run.status);
    }
  }
}

/** Resolves after the signal aborts. A run with the model is interrupted then, and goes on in the next process. */
export async function runInvestigator(signal: AbortSignal, options: InvestigatorOptions): Promise<void> {
  const investigator = new Investigator(options);
  const shared = { pool: options.writePool, logger: options.logger, onSettled: investigator.settled.bind(investigator), ...options.runner };
  const quick = new JobRunner({ ...shared, queue: INVESTIGATIONS_QUEUE, handle: async ([job]) => [await investigator.start(job)] });
  // One at a time in each process: the limit per minute has room for little more than one request.
  const slow = new JobRunner({ ...shared, queue: MODEL_RUNS_QUEUE, batchSize: 1, concurrency: 1, handle: async ([job]) => [await investigator.runModel(job, signal)] });
  await Promise.all([quick.run(signal), slow.run(signal)]);
}
