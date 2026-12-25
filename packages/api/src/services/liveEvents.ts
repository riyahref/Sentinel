import { INCIDENT_CHANGED_CHANNEL, INVESTIGATION_CHANGED_CHANNEL, IncidentChange, InvestigationChange } from "@sentinel/shared";
import { logger } from "../config/logger";
import { redis } from "../config/redis";

/**
 * Call it after the commit. Doesn't wait, because the change is stored already and Redis may be down.
 * Missing one is harmless: dashboards also load the current state.
 */
const publish = (channel: string, change: { incidentId: string }) => {
  redis.publish(channel, JSON.stringify(change)).catch((error: Error) => {
    logger.warn({ channel, incidentId: change.incidentId, error: error.message }, "Failed to publish a change");
  });
};

export const publishIncidentChange = (change: IncidentChange) => publish(INCIDENT_CHANGED_CHANNEL, change);
export const publishInvestigationChange = (change: InvestigationChange) => publish(INVESTIGATION_CHANGED_CHANNEL, change);
