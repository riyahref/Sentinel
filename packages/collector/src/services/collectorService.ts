import { CHECKS_STREAM_NAME, CheckResultInput } from "@sentinel/shared";
import { TargetNotAllowedError, withoutQuery } from "@sentinel/platform";
import { env } from "../config/env";
import { targetClient } from "../config/targets";
import { redis } from "../config/redis";
import { logger } from "../config/logger";
import * as servicesRepository from "../repositories/servicesRepository";
import { ServiceRow } from "../repositories/servicesRepository";
import { CheckLimiter } from "./checkLimiter";

const MAX_PER_HOST = 5;

const activeIntervals = new Map<string, NodeJS.Timeout>();
const serviceHashes = new Map<string, string>();
const pending = new Set<string>();
const limiter = new CheckLimiter({ total: env.MONITOR_MAX_IN_FLIGHT, perHost: MAX_PER_HOST });

function getServiceHash(service: ServiceRow): string {
  return `${service.url}:${service.check_interval_seconds}:${service.expected_status_code}:${service.timeout_ms}`;
}

/** Stored with the check and shown to every user, so network errors are reduced to their code. */
function describeFailure(error: unknown, timeoutMs: number): string {
  if (error instanceof TargetNotAllowedError) {
    return error.message;
  }
  const { name, code, message } = error as { name?: string; code?: unknown; message?: string };
  if (name === "TimeoutError") {
    return `Request timed out after ${timeoutMs}ms`;
  }
  return typeof code === "string" ? `Request failed (${code})` : message || "Request failed";
}

/**
 * Checks a service unless its previous check is still open or waiting. Overlapping checks would pile
 * up on a slow target; the one left out shows as missing coverage.
 */
async function scheduleCheck(service: ServiceRow): Promise<void> {
  if (pending.has(service.id)) {
    logger.warn({ serviceId: service.id }, "Skipped a check, because the previous one hasn't finished");
    return;
  }
  pending.add(service.id);
  try {
    await limiter.run(hostOf(service.url), () => pingService(service));
  } finally {
    pending.delete(service.id);
  }
}

function hostOf(url: string): string {
  return URL.canParse(url) ? new URL(url).hostname : url;
}

async function pingService(service: ServiceRow): Promise<void> {
  const start = Date.now();
  let statusCode: number | null = null;
  let latencyMs: number;
  let errorMessage: string | null = null;

  try {
    const response = await targetClient.get(service.url, { timeoutMs: service.timeout_ms });
    ({ statusCode, latencyMs } = response);
    if (statusCode !== service.expected_status_code) {
      errorMessage = `Expected status code ${service.expected_status_code}, got ${statusCode}`;
    }
  } catch (error) {
    latencyMs = Date.now() - start;
    errorMessage = describeFailure(error, service.timeout_ms);
  }
  const success = errorMessage === null;

  const checkResult: CheckResultInput = {
    serviceId: service.id,
    checkedAt: new Date().toISOString(),
    statusCode,
    latencyMs,
    success,
    errorMessage,
  };

  try {
    logger.info({ serviceId: service.id, url: withoutQuery(service.url), success, latencyMs, statusCode }, "Publishing check result to Redis");
    await redis.xadd(
      CHECKS_STREAM_NAME,
      "*",
      "payload",
      JSON.stringify(checkResult)
    );
  } catch (error) {
    logger.error({ error, serviceId: service.id, url: withoutQuery(service.url) }, "Failed to publish check result to Redis Stream");
  }
}

function stopSchedule(serviceId: string): void {
  const interval = activeIntervals.get(serviceId);
  if (interval) {
    clearInterval(interval);
    activeIntervals.delete(serviceId);
    serviceHashes.delete(serviceId);
    logger.info({ serviceId }, "Stopped schedule for service");
  }
}

function startSchedule(service: ServiceRow): void {
  stopSchedule(service.id);

  const hash = getServiceHash(service);
  serviceHashes.set(service.id, hash);

  logger.info({ serviceId: service.id, url: withoutQuery(service.url), intervalSec: service.check_interval_seconds }, "Started schedule for service");
  
  // Run first check immediately in background
  scheduleCheck(service).catch((err) => {
    logger.error({ err, serviceId: service.id }, "Error in initial service check execution");
  });

  const interval = setInterval(() => {
    scheduleCheck(service).catch((err) => {
      logger.error({ err, serviceId: service.id }, "Error in service check execution");
    });
  }, service.check_interval_seconds * 1000);

  activeIntervals.set(service.id, interval);
}

export async function reloadSchedules(): Promise<void> {
  try {
    const services = await servicesRepository.listServices();
    const currentServiceIds = new Set(services.map((s) => s.id));

    // Clear removed services
    for (const activeId of activeIntervals.keys()) {
      if (!currentServiceIds.has(activeId)) {
        stopSchedule(activeId);
      }
    }

    // Schedule / update active services
    for (const service of services) {
      const activeHash = serviceHashes.get(service.id);
      const targetHash = getServiceHash(service);

      if (!activeHash || activeHash !== targetHash) {
        startSchedule(service);
      }
    }
  } catch (error) {
    logger.error({ error }, "Error while reloading collector schedules");
  }
}

export function cleanupAll(): void {
  for (const interval of activeIntervals.values()) {
    clearInterval(interval);
  }
  activeIntervals.clear();
  serviceHashes.clear();
  limiter.clear();
  pending.clear();
}
