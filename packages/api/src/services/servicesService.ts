import { CreateServiceInput } from "@sentinel/shared";
import * as servicesRepository from "../repositories/servicesRepository";
import * as checksRepository from "../repositories/checksRepository";
import * as incidentsRepository from "../repositories/incidentsRepository";
import { generateApiKey, hashApiKey } from "../utils/crypto";
import { calculateUptimePercentage, calculateLatencyPercentiles } from "./metricsCalculator";

export async function createService(input: CreateServiceInput) {
  const apiKey = generateApiKey();
  const apiKeyHash = hashApiKey(apiKey);
  const service = await servicesRepository.createService(input, apiKeyHash);
  
  return {
    ...service,
    apiKey,
  };
}

export async function getServiceDetails(serviceId: string) {
  const service = await servicesRepository.getServiceById(serviceId);
  if (!service) return null;

  const checks24h = await checksRepository.getChecksForService(serviceId, "24 hours", 500);
  const checks7d = await checksRepository.getChecksForService(serviceId, "7 days", 1000);
  const checks30d = await checksRepository.getChecksForService(serviceId, "30 days", 2000);

  const incidents = await incidentsRepository.getIncidentsForService(serviceId);
  const openIncidents = incidents.filter((inc) => inc.resolved_at === null);

  const latestCheck = checks24h[0] || await checksRepository.getLatestCheckForService(serviceId);

  let status: "UP" | "DOWN" | "DEGRADED" = "UP";
  if (latestCheck) {
    if (!latestCheck.success) {
      status = "DOWN";
    } else if (openIncidents.length > 0 || (latestCheck.latency_ms && latestCheck.latency_ms > 1000)) {
      status = "DEGRADED";
    }
  }

  const uptime24h = calculateUptimePercentage(checks24h);
  const uptime7d = calculateUptimePercentage(checks7d);
  const uptime30d = calculateUptimePercentage(checks30d);
  const latencies = calculateLatencyPercentiles(checks24h);

  return {
    ...service,
    status,
    lastCheckAt: latestCheck ? latestCheck.checked_at : null,
    latestCheck,
    uptime: {
      "24h": uptime24h,
      "7d": uptime7d,
      "30d": uptime30d,
    },
    latency: latencies,
  };
}

export async function listServices() {
  const services = await servicesRepository.listServices();

  const enrichedServices = await Promise.all(
    services.map(async (service) => {
      const details = await getServiceDetails(service.id);
      return details || {
        ...service,
        status: "UP",
        lastCheckAt: null,
        uptime: { "24h": 100, "7d": 100, "30d": 100 },
        latency: { p50: 0, p95: 0, p99: 0 },
      };
    })
  );

  return enrichedServices;
}
