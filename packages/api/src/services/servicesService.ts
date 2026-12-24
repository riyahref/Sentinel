import { CreateServiceInput, UserRole } from "@sentinel/shared";
import { TargetNotAllowedError, withoutQuery } from "@sentinel/platform";
import { targetClient } from "../config/targets";
import { withTransaction } from "../db/transaction";
import { recordAudit } from "../repositories/auditRepository";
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

export async function createService(userId: string, input: CreateServiceInput) {
  await assertTargetAllowed(input.url);
  const apiKey = generateApiKey();
  const apiKeyHash = hashApiKey(apiKey);
  const service = await withTransaction(async (db) => {
    const created = await servicesRepository.createService(db, input, apiKeyHash);
    await recordAudit(db, {
      userId,
      action: "service.created",
      targetType: "service",
      targetId: created.id,
      detail: { name: created.name, url: withoutQuery(created.url) },
    });
    return created;
  });

  return {
    ...service,
    apiKey,
  };
}

function presentService(health: ServiceHealth, role: UserRole) {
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
    // The query string can hold a token.
    url: role === "admin" ? service.url : withoutQuery(service.url),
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

export async function getServiceDetails(serviceId: string, role: UserRole) {
  const health = await servicesRepository.getServiceWithHealth(serviceId);
  if (!health) {
    throw new NotFoundError("Service not found");
  }
  return presentService(health, role);
}

export async function listServices(role: UserRole) {
  return (await servicesRepository.listServicesWithHealth()).map((health) => presentService(health, role));
}
