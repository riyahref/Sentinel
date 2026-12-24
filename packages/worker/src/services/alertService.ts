import { NOTIFICATIONS_STREAM_NAME, StoredRuleCondition, readStoredRuleCondition } from "@sentinel/shared";
import { redis } from "../config/redis";
import { logger } from "../config/logger";
import * as repo from "../repositories/alertRulesRepository";
import {
  evaluateConsecutiveFailures,
  evaluateLatencyP95Threshold,
  evaluateErrorRateThreshold,
} from "../rules";

async function isRuleBreached(serviceId: string, condition: StoredRuleCondition): Promise<boolean> {
  switch (condition.type) {
    case "consecutive_failures": {
      const checks = await repo.getRecentChecksForService(serviceId, Math.max(condition.count, 20));
      return evaluateConsecutiveFailures(checks, condition);
    }
    case "latency_p95_threshold": {
      const checks = await repo.getRecentChecksForService(serviceId, condition.sampleWindow);
      return evaluateLatencyP95Threshold(checks, condition);
    }
    case "error_rate_threshold": {
      const errors = await repo.getRecentErrorsForService(serviceId, condition.windowSeconds);
      return evaluateErrorRateThreshold(errors, condition);
    }
  }
}

async function evaluateRule(rule: repo.AlertRuleRow, serviceId: string, serviceName: string): Promise<void> {
  const condition = readStoredRuleCondition(rule.type, rule.config);
  if (!condition) {
    logger.warn({ ruleId: rule.id, serviceId, type: rule.type }, "Skipping alert rule with an unusable type or config");
    return;
  }
  const isBreaching = await isRuleBreached(serviceId, condition);
  const openIncident = await repo.getOpenIncident(serviceId, rule.id);

  if (isBreaching) {
    // Rule is breaching. If no incident open, open one & notify
    if (!openIncident) {
      const summary = `Service '${serviceName}' breached rule '${rule.type}' (${JSON.stringify(rule.config)})`;
      const incident = await repo.createIncident(serviceId, rule.id, summary);
      if (!incident) {
        // Another worker opened it between our read and insert, and sends the notification.
        return;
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

export async function evaluateRulesForService(serviceId: string): Promise<void> {
  try {
    const rules = await repo.getEnabledAlertRulesForService(serviceId);
    if (!rules || rules.length === 0) {
      return;
    }

    const serviceName = await repo.getServiceName(serviceId);

    for (const rule of rules) {
      try {
        await evaluateRule(rule, serviceId, serviceName);
      } catch (error: any) {
        // One failing rule must not keep the service's other rules from alerting.
        logger.error({ error: error.message || error, serviceId, ruleId: rule.id }, "Error while evaluating an alert rule");
      }
    }
  } catch (error: any) {
    logger.error({ error: error.message || error, serviceId }, "Error during rule evaluation for service");
  }
}
