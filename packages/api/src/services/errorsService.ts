import { ERRORS_STREAM_NAME, ErrorEventInput } from "@sentinel/shared";
import * as errorsRepository from "../repositories/errorsRepository";
import { redis } from "../config/redis";
import { logger } from "../config/logger";

function mapRangeToSqlInterval(range?: string): string {
  switch (range) {
    case "1h":
      return "1 hour";
    case "7d":
      return "7 days";
    case "30d":
      return "30 days";
    case "24h":
    default:
      return "24 hours";
  }
}

export async function createErrorEvent(serviceId: string, input: ErrorEventInput) {
  const errorEvent = await errorsRepository.createErrorEvent(serviceId, input);

  redis
    .xadd(
      ERRORS_STREAM_NAME,
      "*",
      "payload",
      JSON.stringify({
        serviceId,
        errorId: errorEvent.id,
        occurredAt: errorEvent.occurred_at,
      })
    )
    .catch((err: any) => {
      logger.error({ err, serviceId }, "Failed to publish error event to Redis stream");
    });

  return errorEvent;
}

export function getErrorsForService(serviceId: string, range?: string, limit: number = 100) {
  const sqlInterval = mapRangeToSqlInterval(range);
  return errorsRepository.getErrorsForService(serviceId, sqlInterval, limit);
}
