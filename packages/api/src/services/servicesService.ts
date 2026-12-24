import { CreateServiceInput, TIMEOUT_NOT_BELOW_INTERVAL, UpdateServiceInput, UserRole, isTimeoutBelowInterval } from "@sentinel/shared";
import { TargetNotAllowedError, withoutQuery } from "@sentinel/platform";
import { targetClient } from "../config/targets";
import { withTransaction } from "../db/transaction";
import { createApiKey } from "../repositories/apiKeysRepository";
import { recordAudit } from "../repositories/auditRepository";
import * as servicesRepository from "../repositories/servicesRepository";
import { ServiceHealth } from "../repositories/servicesRepository";
import { AppError, NotFoundError, ValidationError } from "../utils/errors";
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
    await createApiKey(db, created.id, { name: "default", scopes: ["errors:write"] }, apiKeyHash);
    await servicesRepository.scheduleCheck(db, created.id, 0);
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

export async function updateService(userId: string, serviceId: string, change: UpdateServiceInput) {
  if (change.url !== undefined) {
    // Before the transaction, because it may wait for DNS.
    await assertTargetAllowed(change.url);
  }
  return withTransaction(async (db) => {
    const current = await servicesRepository.lockService(db, serviceId);
    if (!current) {
      throw new NotFoundError("Service not found");
    }
    // A service from before the limits can still be renamed. They apply once either value is touched.
    if (change.timeoutMs !== undefined || change.checkIntervalSeconds !== undefined) {
      const timeout = change.timeoutMs ?? current.timeout_ms;
      const interval = change.checkIntervalSeconds ?? current.check_interval_seconds;
      if (!isTimeoutBelowInterval(timeout, interval)) {
        throw new ValidationError("Invalid request body", {
          formErrors: [],
          fieldErrors: { timeoutMs: [TIMEOUT_NOT_BELOW_INTERVAL] },
        });
      }
    }
    const updated = await servicesRepository.updateService(db, serviceId, change);
    // The schedule belongs to the old values otherwise: a day could pass before a new interval counts.
    if (updated.url !== current.url) {
      await servicesRepository.scheduleCheck(db, serviceId, 0);
    } else if (updated.check_interval_seconds !== current.check_interval_seconds) {
      await servicesRepository.scheduleCheck(db, serviceId, updated.check_interval_seconds);
    }
    await recordAudit(db, {
      userId,
      action: "service.updated",
      targetType: "service",
      targetId: serviceId,
      detail: { ...change, ...(change.url !== undefined && { url: withoutQuery(change.url) }) },
    });
    return updated;
  });
}

export async function deleteService(userId: string, serviceId: string): Promise<void> {
  await withTransaction(async (db) => {
    const deleted = await servicesRepository.deleteService(db, serviceId);
    if (!deleted) {
      throw new NotFoundError("Service not found");
    }
    await recordAudit(db, {
      userId,
      action: "service.deleted",
      targetType: "service",
      targetId: serviceId,
      detail: { name: deleted.name, url: withoutQuery(deleted.url) },
    });
  });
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
