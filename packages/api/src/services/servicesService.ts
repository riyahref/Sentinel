import { CreateServiceInput } from "@sentinel/shared";
import { TargetNotAllowedError } from "@sentinel/platform";
import { targetClient } from "../config/targets";
import * as servicesRepository from "../repositories/servicesRepository";
import { ServiceHealth } from "../repositories/servicesRepository";
import { AppError, NotFoundError } from "../utils/errors";
import { generateApiKey, hashApiKey } from "../utils/crypto";
import { calculateCoverage, calculateUptimePercentage, determineStatus } from "./metricsCalculator";

const DAY_SECONDS = 86_400;

async function assertTargetAllowed(url: string): Promise<void> {
  try {
    await targetClient.checkUrl(url);
  } catch (error) {
    if (error instanceof TargetNotAllowedError) {
      throw new AppError(error.message, 400, error.code);
    }
    throw error;
  }
}

export async function createService(input: CreateServiceInput) {
  await assertTargetAllowed(input.url);
  const apiKey = generateApiKey();
  const apiKeyHash = hashApiKey(apiKey);
  const service = await servicesRepository.createService(input, apiKeyHash);
  
  return {
    ...service,
    apiKey,
  };
}

function presentService(health: ServiceHealth) {
  const { service, latestCheck, counts, ageSeconds } = health;
  const coverage = (total: number, days: number) =>
    calculateCoverage({
      total,
      intervalSeconds: service.check_interval_seconds,
      windowSeconds: days * DAY_SECONDS,
      ageSeconds,
    });
  // 0 means no data here, as before. Only uptime may be null in the API contract.
  const [p50, p95, p99] = health.percentiles ?? [0, 0, 0];

  return {
    ...service,
    status: determineStatus(health),
    lastCheckAt: latestCheck ? latestCheck.checked_at : null,
    latestCheck,
    uptime: {
      "24h": calculateUptimePercentage(counts["24h"]),
      "7d": calculateUptimePercentage(counts["7d"]),
      "30d": calculateUptimePercentage(counts["30d"]),
    },
    coverage: {
      "24h": coverage(counts["24h"].total, 1),
      "7d": coverage(counts["7d"].total, 7),
      "30d": coverage(counts["30d"].total, 30),
    },
    latency: { p50, p95, p99 },
  };
}

export async function getServiceDetails(serviceId: string) {
  const health = await servicesRepository.getServiceWithHealth(serviceId);
  if (!health) {
    throw new NotFoundError("Service not found");
  }
  return presentService(health);
}

export async function listServices() {
  return (await servicesRepository.listServicesWithHealth()).map(presentService);
}
