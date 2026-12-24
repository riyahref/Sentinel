import { INCIDENT_CHANGED_CHANNEL, IncidentChange } from "@sentinel/shared";
import { logger } from "../config/logger";
import { redis } from "../config/redis";

/**
 * Call it after the commit. Doesn't wait, because the change is stored already and Redis may be down.
 * Missing one is harmless: dashboards also load the current state.
 */
export function publishIncidentChange(change: IncidentChange): void {
  redis.publish(INCIDENT_CHANGED_CHANNEL, JSON.stringify(change)).catch((error: Error) => {
    logger.warn({ incidentId: change.incidentId, error: error.message }, "Failed to publish an incident change");
  });
}
