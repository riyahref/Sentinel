import dns from "dns";
import net from "net";
import { CheckResultInput } from "@sentinel/shared";
import { Counter, Gauge, Histogram, TargetNotAllowedError, describeError, parseAddress, pause, withoutQuery } from "@sentinel/platform";
import { env } from "../config/env";
import { targetClient } from "../config/targets";
import { redis } from "../config/redis";
import { logger } from "../config/logger";
import { DueService, claimDueServices } from "../repositories/schedulesRepository";
import { CheckLimiter } from "./checkLimiter";
import { ResultPublisher } from "./resultPublisher";

const MAX_PER_ADDRESS = 5;
/** Docker ends a container 10 seconds after asking it to stop. */
const SHUTDOWN_WAIT_MS = 8000;

const startDelay = new Histogram({
  name: "sentinel_check_start_delay_seconds",
  help: "Time from when a check was due until it started",
  buckets: [0.5, 1, 2, 5, 10, 15, 30, 60, 300],
});
const checksTotal = new Counter({ name: "sentinel_checks_total", help: "Finished checks", labelNames: ["result"] });
const waitingResults = new Gauge({ name: "sentinel_results_waiting", help: "Results kept in memory while Redis is down" });
const droppedResults = new Gauge({ name: "sentinel_results_dropped", help: "Results lost because too many were waiting" });

interface Failure {
  message: string;
  code: string;
}

/** Stored with the check and shown to every user, so network errors are reduced to their code. */
function describeFailure(error: unknown, timeoutMs: number): Failure {
  if (error instanceof TargetNotAllowedError) {
    return { message: error.message, code: error.code };
  }
  const { name, code, message } = error as { name?: string; code?: unknown; message?: string };
  if (name === "TimeoutError") {
    return { message: `Request timed out after ${timeoutMs}ms`, code: "ETIMEDOUT" };
  }
  if (typeof code === "string") {
    return { message: `Request failed (${code})`, code: code.slice(0, 100) };
  }
  return { message: message || "Request failed", code: message === "Too many redirects" ? "TOO_MANY_REDIRECTS" : "UNKNOWN" };
}

/**
 * What the limit per target counts. Several names can lead to one server, so names alone don't tell.
 * A name that doesn't resolve in time counts as itself; the check then reports the reason.
 */
async function addressesOf(url: string, timeoutMs: number): Promise<string[]> {
  if (!URL.canParse(url)) return [url];
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
  const normalise = (address: string) => parseAddress(address)?.toString() ?? address;
  if (net.isIP(host)) return [normalise(host)];
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<null>((resolve) => (timer = setTimeout(resolve, timeoutMs, null)));
  const lookup = dns.promises.lookup(host, { all: true }).catch(() => null);
  const found = await Promise.race([lookup, timeout]);
  clearTimeout(timer);
  return found?.length ? [...new Set(found.map(({ address }) => normalise(address)))] : [host];
}

export interface CollectorOptions {
  /** Shows in check_schedules which process took a check. */
  name: string;
  tickMs?: number;
}

/** Takes due checks from Postgres, makes the requests and passes the results on. */
export class Collector {
  readonly publisher = new ResultPublisher(redis);
  private readonly limiter = new CheckLimiter({ total: env.MONITOR_MAX_IN_FLIGHT, perAddress: MAX_PER_ADDRESS });
  /** Every claimed check that isn't finished, by service. */
  private readonly checks = new Map<string, Promise<void>>();
  /** Still looking up their address, so the limiter doesn't know them yet. */
  private preparing = 0;

  constructor(private readonly options: CollectorOptions) {}

  /** Resolves after the signal aborts and the checks in progress are finished or given up. */
  async run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      await this.claim();
      await pause(this.options.tickMs ?? 1000, signal);
      if (this.publisher.waiting > 0) void this.publisher.flush();
    }
    this.limiter.clear();
    await Promise.race([Promise.all(this.checks.values()), pause(SHUTDOWN_WAIT_MS)]);
  }

  private async claim(): Promise<void> {
    const free = this.limiter.free - this.preparing;
    if (free <= 0) return;
    let due: DueService[];
    try {
      due = await claimDueServices(free, this.options.name);
    } catch (error) {
      // Alerts need Postgres too, so nothing is checked meanwhile. The gap shows as missing coverage.
      logger.error({ error: describeError(error) }, "Claiming due checks failed");
      return;
    }
    for (const service of due) {
      if (this.checks.has(service.id)) {
        // Overlapping checks would pile up on a slow target.
        logger.warn({ serviceId: service.id }, "Skipped a check, because the previous one hasn't finished");
        continue;
      }
      const check = this.check(service)
        .catch((error) => logger.error({ serviceId: service.id, error: describeError(error) }, "A check failed unexpectedly"))
        .finally(() => this.checks.delete(service.id));
      this.checks.set(service.id, check);
    }
  }

  private async check(service: DueService): Promise<void> {
    this.preparing++;
    let addresses: string[];
    try {
      addresses = await addressesOf(service.url, service.timeout_ms);
    } finally {
      this.preparing--;
    }
    const result = await this.limiter.run(addresses, () => this.request(service));
    logger.info(
      { serviceId: service.id, url: withoutQuery(service.url), success: result.success, latencyMs: result.latencyMs, statusCode: result.statusCode },
      "Checked a service"
    );
    checksTotal.inc({ result: result.success ? "success" : "failure" });
    await this.publisher.publish(result);
    waitingResults.set(this.publisher.waiting);
    droppedResults.set(this.publisher.dropped);
  }

  private async request(service: DueService): Promise<CheckResultInput> {
    const start = Date.now();
    startDelay.observe(Math.max(0, start - service.due_at.getTime()) / 1000);
    let statusCode: number | null = null;
    let latencyMs: number;
    let failure: { message: string; code: string | null } | null = null;
    try {
      const response = await targetClient.get(service.url, { timeoutMs: service.timeout_ms });
      ({ statusCode, latencyMs } = response);
      if (statusCode !== service.expected_status_code) {
        failure = { message: `Expected status code ${service.expected_status_code}, got ${statusCode}`, code: null };
      }
    } catch (error) {
      latencyMs = Date.now() - start;
      failure = describeFailure(error, service.timeout_ms);
    }
    return {
      serviceId: service.id,
      checkedAt: new Date().toISOString(),
      statusCode,
      latencyMs,
      success: failure === null,
      errorMessage: failure?.message ?? null,
      errorCode: failure?.code ?? null,
    };
  }
}
