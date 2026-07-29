import { CHECKS_STREAM_NAME, CheckResultInput } from "@sentinel/shared";
import { redis } from "../config/redis";
import { logger } from "../config/logger";
import * as servicesRepository from "../repositories/servicesRepository";
import { ServiceRow } from "../repositories/servicesRepository";

const activeIntervals = new Map<string, NodeJS.Timeout>();
const serviceHashes = new Map<string, string>();

function getServiceHash(service: ServiceRow): string {
  return `${service.url}:${service.check_interval_seconds}:${service.expected_status_code}:${service.timeout_ms}`;
}

async function pingService(service: ServiceRow): Promise<void> {
  const start = Date.now();
  let statusCode: number | null = null;
  let success = false;
  let errorMessage: string | null = null;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort();
  }, service.timeout_ms);

  try {
    const res = await fetch(service.url, {
      method: "GET",
      signal: controller.signal,
    });

    statusCode = res.status;
    success = res.status === service.expected_status_code;
    if (!success) {
      errorMessage = `Expected status code ${service.expected_status_code}, got ${statusCode}`;
    }
  } catch (error: any) {
    statusCode = null;
    success = false;
    if (error.name === "AbortError") {
      errorMessage = `Request timed out after ${service.timeout_ms}ms`;
    } else {
      errorMessage = error.message || String(error);
    }
  } finally {
    clearTimeout(timeoutId);
  }

  const latencyMs = Date.now() - start;

  const checkResult: CheckResultInput = {
    serviceId: service.id,
    checkedAt: new Date().toISOString(),
    statusCode,
    latencyMs,
    success,
    errorMessage,
  };

  try {
    logger.info({ serviceId: service.id, url: service.url, success, latencyMs, statusCode }, "Publishing check result to Redis");
    await redis.xadd(
      CHECKS_STREAM_NAME,
      "*",
      "payload",
      JSON.stringify(checkResult)
    );
  } catch (error) {
    logger.error({ error, serviceId: service.id, url: service.url }, "Failed to publish check result to Redis Stream");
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

  logger.info({ serviceId: service.id, url: service.url, intervalSec: service.check_interval_seconds }, "Started schedule for service");
  
  // Run first check immediately in background
  pingService(service).catch((err) => {
    logger.error({ err, serviceId: service.id }, "Error in initial service check execution");
  });

  const interval = setInterval(() => {
    pingService(service).catch((err) => {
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
}
