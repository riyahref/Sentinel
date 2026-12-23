import { NOTIFICATIONS_STREAM_NAME } from "@sentinel/shared";
import { redis } from "../config/redis";
import { logger } from "../config/logger";
import * as repo from "../repositories/alertRulesRepository";
import {
  evaluateConsecutiveFailures,
  evaluateLatencyP95Threshold,
  evaluateErrorRateThreshold,
} from "../rules";

export async function evaluateRulesForService(serviceId: string): Promise<void> {
  try {
    const rules = await repo.getEnabledAlertRulesForService(serviceId);
    if (!rules || rules.length === 0) {
      return;
    }

    const serviceName = await repo.getServiceName(serviceId);

    for (const rule of rules) {
      let isBreaching = false;

      switch (rule.type) {
        case "consecutive_failures": {
          const count = rule.config?.count || 3;
          const checks = await repo.getRecentChecksForService(serviceId, Math.max(count, 20));
          isBreaching = evaluateConsecutiveFailures(checks, { count });
          break;
        }
        case "latency_p95_threshold": {
          const thresholdMs = rule.config?.thresholdMs || 500;
          const sampleWindow = rule.config?.sampleWindow || 10;
          const checks = await repo.getRecentChecksForService(serviceId, sampleWindow);
          isBreaching = evaluateLatencyP95Threshold(checks, { thresholdMs, sampleWindow });
          break;
        }
        case "error_rate_threshold": {
          const maxErrors = rule.config?.maxErrors || 5;
          const windowSeconds = rule.config?.windowSeconds || 300;
          const errors = await repo.getRecentErrorsForService(serviceId, windowSeconds);
          isBreaching = evaluateErrorRateThreshold(errors, { maxErrors });
          break;
        }
        default:
          logger.warn({ ruleId: rule.id, type: rule.type }, "Unknown rule type encountered");
          continue;
      }

      const openIncident = await repo.getOpenIncident(serviceId, rule.id);

      if (isBreaching) {
        // Rule is breaching. If no incident open, open one & notify
        if (!openIncident) {
          const summary = `Service '${serviceName}' breached rule '${rule.type}' (${JSON.stringify(rule.config)})`;
          const incident = await repo.createIncident(serviceId, rule.id, summary);
          if (!incident) {
            // Another worker opened it between our read and insert, and sends the notification.
            continue;
          }
          logger.info({ incidentId: incident.id, serviceId, ruleId: rule.id }, "Incident opened due to rule breach");

          // Enqueue notification job to Redis stream
          const notificationPayload = {
            event: "incident_opened",
            incidentId: incident.id,
            serviceId,
            serviceName,
            ruleId: rule.id,
            summary,
            timestamp: new Date().toISOString(),
          };

          await redis.xadd(
            NOTIFICATIONS_STREAM_NAME,
            "*",
            "payload",
            JSON.stringify(notificationPayload)
          );
          logger.info({ stream: NOTIFICATIONS_STREAM_NAME, incidentId: incident.id }, "Enqueued incident_opened notification");
        }
      } else {
        // Rule is passing. If incident is open, auto-resolve & notify recovery
        if (openIncident) {
          const resolved = await repo.resolveIncident(openIncident.id);
          const summary = `Service '${serviceName}' rule '${rule.type}' recovered to normal`;
          logger.info({ incidentId: resolved.id, serviceId, ruleId: rule.id }, "Incident auto-resolved");

          const notificationPayload = {
            event: "incident_resolved",
            incidentId: resolved.id,
            serviceId,
            serviceName,
            ruleId: rule.id,
            summary,
            timestamp: new Date().toISOString(),
          };

          await redis.xadd(
            NOTIFICATIONS_STREAM_NAME,
            "*",
            "payload",
            JSON.stringify(notificationPayload)
          );
          logger.info({ stream: NOTIFICATIONS_STREAM_NAME, incidentId: resolved.id }, "Enqueued incident_resolved notification");
        }
      }
    }
  } catch (error: any) {
    logger.error({ error: error.message || error, serviceId }, "Error during rule evaluation for service");
  }
}
