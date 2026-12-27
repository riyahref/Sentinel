import { InvestigationReport } from "@sentinel/shared";
import { Queryable, RUN_LIMITS, Reservation, pause } from "@sentinel/platform";
import { Facts } from "../evidence/collect";
import { EvidenceLedger } from "../evidence/ledger";
import { Message, ModelProvider, ModelReply, ModelRequest, ProviderError, TokenUsage, estimateTokens } from "../model/provider";
import { REPORT_PROMPT, REPORT_SCHEMA, RESEARCH_PROMPT } from "../prompts/investigate/v1";
import { renderBundle } from "./bundle";
import { checkReport } from "./checkReport";
import { TOOL_DEFINITIONS, Toolbox, ToolStep } from "./tools";

export const TOOL_ROUNDS = 2;
export const WALL_TIME_MS = 6 * 60_000;
/** A tool round only starts when the whole run, its report included, is expected to stay below this. */
export const TARGET_TOKENS = 15_000;

/** Thinking counts as output. */
const RESEARCH_OUTPUT = 800;
const REPORT_OUTPUT = 1800;
/** About 800 tokens for the results of one round. */
const ROUND_BYTES = 2400;
/** Kept for the report: waiting for the limit per minute, and the answer. */
const REPORT_TIME_MS = 130_000;
const RETRY_PAUSE_MS = 2000;

/** Why there is no report from the model. The heuristic one is shown instead. */
export type FallbackReason =
  | "daily_limit"
  | "run_limit"
  | "minute_limit"
  | "time_limit"
  | "rate_limited"
  | "provider_unavailable"
  | "provider_rejected"
  | "invalid_report"
  | "report_too_long";

export interface Limiter {
  /** What this run has used before, for example before a crash. */
  used(): Promise<{ requests: number; tokens: number }>;
  reserve(tokens: number): Promise<Reservation>;
  settle(reservationId: string, usage: TokenUsage | null, countedTokens: number, blockMs: number): Promise<void>;
}

export interface Investigation {
  outcome: { status: "completed"; report: InvestigationReport } | { status: "fallback"; reason: FallbackReason };
  refusedScopes: number;
}

export interface InvestigateOptions {
  db: Queryable;
  provider: ModelProvider;
  limiter: Limiter;
  facts: Facts;
  ledger: EvidenceLedger;
  heuristic: InvestigationReport;
  /** Stored at once, so a crash leaves a trace of what was done. */
  onStep(step: ToolStep): Promise<void>;
  signal: AbortSignal;
  startedAt?: number;
  wallTimeMs?: number;
}

/** Ends the run with a reason. */
class Stop extends Error {
  constructor(readonly reason: FallbackReason) {
    super(reason);
  }
}

const REASONS = { rate_limited: "rate_limited", unavailable: "provider_unavailable", timeout: "provider_unavailable", rejected: "provider_rejected", invalid_output: "invalid_report" } as const;

/**
 * At most two rounds of tools, then the report, and one retry. The report is a new, short conversation, because
 * the provider accepts tools or a strict schema but not both. Limits are checked before each request, and a
 * round of tools never uses up what the report needs.
 */
export async function investigate(options: InvestigateOptions): Promise<Investigation> {
  const { db, provider, limiter, facts, ledger, heuristic, onStep, signal } = options;
  const deadline = (options.startedAt ?? Date.now()) + (options.wallTimeMs ?? WALL_TIME_MS);
  const timeLeft = () => deadline - Date.now();
  const shown = new Set<string>();
  const bundle = renderBundle(facts, ledger, heuristic, shown);
  const toolbox = new Toolbox({ db, facts, ledger }, shown);
  const results: string[] = [];

  const sizeOf = (request: ModelRequest) => estimateTokens(provider.body(request)) + request.maxOutputTokens;
  const reportRequest = (temperature = 0.3): ModelRequest => ({
    messages: [
      { role: "system", content: REPORT_PROMPT },
      { role: "user", content: [bundle, ...(results.length ? [`<evidence>\n${results.join("\n")}\n</evidence>`] : [])].join("\n\n") },
    ],
    schema: REPORT_SCHEMA,
    maxOutputTokens: REPORT_OUTPUT,
    temperature,
  });

  /** Waits for its turn, books the request, sends it and settles it, whatever happens. */
  const send = async (request: ModelRequest, spareMs: number): Promise<ModelReply> => {
    const size = sizeOf(request);
    signal.throwIfAborted();
    if (timeLeft() - spareMs <= 0) throw new Stop("time_limit");
    let reservation = await limiter.reserve(size);
    while (reservation.status === "wait") {
      if (reservation.waitMs > timeLeft() - spareMs) throw new Stop("minute_limit");
      await pause(reservation.waitMs, signal);
      signal.throwIfAborted();
      reservation = await limiter.reserve(size);
    }
    if (reservation.status === "refused") throw new Stop(reservation.limit === "day" ? "daily_limit" : reservation.limit === "run" ? "run_limit" : "minute_limit");
    const { id } = reservation;
    const ranOut = AbortSignal.timeout(Math.max(1, timeLeft() - spareMs));
    try {
      const reply = await provider.send(request, AbortSignal.any([signal, ranOut]));
      await limiter.settle(id, reply.usage, reply.usage.input + reply.usage.output, 0);
      return reply;
    } catch (error) {
      if (error instanceof ProviderError) {
        await limiter.settle(id, null, error.options.mayHaveCounted ? size : 0, error.kind === "rate_limited" ? error.options.retryAfterMs ?? 60_000 : 0);
        throw error;
      }
      if (signal.aborted || ranOut.aborted) {
        await limiter.settle(id, null, size, 0);
        signal.throwIfAborted();
        throw new Stop("time_limit");
      }
      throw error;
    }
  };

  const research = async (): Promise<void> => {
    const messages: Message[] = [{ role: "system", content: RESEARCH_PROMPT }, { role: "user", content: bundle }];
    for (let round = 0; round < TOOL_ROUNDS; round++) {
      const request: ModelRequest = { messages, tools: TOOL_DEFINITIONS, maxOutputTokens: RESEARCH_OUTPUT, temperature: 0.3 };
      const { requests, tokens } = await limiter.used();
      const expected = tokens + sizeOf(request) + sizeOf(reportRequest()) + Math.ceil(ROUND_BYTES / 3);
      if (requests + 2 > RUN_LIMITS.requests || expected > TARGET_TOKENS || timeLeft() < REPORT_TIME_MS) return;
      let reply: ModelReply;
      try {
        reply = await send(request, REPORT_TIME_MS);
      } catch (error) {
        // The report can do without this round, except when nothing would be accepted any more.
        if (error instanceof ProviderError && error.kind !== "rejected") return;
        if (error instanceof Stop && error.reason !== "daily_limit") return;
        throw error;
      }
      if (reply.stop !== "tool_calls") return;
      const steps = await toolbox.run(reply.toolCalls, ROUND_BYTES);
      for (const step of steps) await onStep(step);
      results.push(...steps.filter((step) => !step.isError).map((step) => step.output));
      messages.push(
        { role: "assistant", content: reply.text, toolCalls: reply.toolCalls },
        ...reply.toolCalls.map((call, n): Message => ({ role: "tool", toolCallId: call.id, content: steps[n].output }))
      );
    }
  };

  const write = async (): Promise<InvestigationReport> => {
    let reason: FallbackReason = "invalid_report";
    for (const temperature of [0.3, 0]) {
      try {
        const reply = await send(reportRequest(temperature), 0);
        const report = reply.stop === "answer" ? checkReport(reply.text, ledger, shown) : null;
        if (report) return report;
        reason = reply.stop === "length" ? "report_too_long" : "invalid_report";
      } catch (error) {
        if (error instanceof Stop && temperature === 0 && error.reason !== "time_limit") throw new Stop(reason);
        if (!(error instanceof ProviderError)) throw error;
        reason = REASONS[error.kind];
        if (error.kind === "rejected") break;
        if (temperature > 0 && (error.kind === "unavailable" || error.kind === "timeout")) await pause(RETRY_PAUSE_MS, signal);
      }
      signal.throwIfAborted();
      if (timeLeft() <= 0) throw new Stop("time_limit");
    }
    throw new Stop(reason);
  };

  try {
    await research();
    return { outcome: { status: "completed", report: await write() }, refusedScopes: toolbox.refusedScopes };
  } catch (error) {
    if (error instanceof Stop) return { outcome: { status: "fallback", reason: error.reason }, refusedScopes: toolbox.refusedScopes };
    if (error instanceof ProviderError) return { outcome: { status: "fallback", reason: REASONS[error.kind] }, refusedScopes: toolbox.refusedScopes };
    throw error;
  }
}
