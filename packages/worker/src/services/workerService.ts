import { CHECKS_STREAM_NAME, ERRORS_STREAM_NAME, checkResultSchema } from "@sentinel/shared";
import { redis } from "../config/redis";
import { logger } from "../config/logger";
import * as checksRepository from "../repositories/checksRepository";
import { evaluateRulesForService } from "./alertService";

const GROUP_NAME = "worker-group";
const CONSUMER_NAME = `worker-${Math.random().toString(36).substring(2, 10)}`;

export async function initializeConsumerGroup(): Promise<void> {
  const streams = [CHECKS_STREAM_NAME, ERRORS_STREAM_NAME];
  for (const stream of streams) {
    try {
      await redis.xgroup("CREATE", stream, GROUP_NAME, "$", "MKSTREAM");
      logger.info({ stream, group: GROUP_NAME }, "Created Redis Stream consumer group");
    } catch (error: any) {
      if (error.message.includes("BUSYGROUP")) {
        logger.info({ stream, group: GROUP_NAME }, "Redis Stream consumer group already exists");
      } else {
        logger.error({ error, stream }, "Failed to create Redis Stream consumer group");
        throw error;
      }
    }
  }
}

export async function runWorkerLoop(signal: AbortSignal): Promise<void> {
  logger.info({ consumer: CONSUMER_NAME }, "Worker loop started; waiting for check/error events...");

  while (!signal.aborted) {
    try {
      const streams = await redis.xreadgroup(
        "GROUP",
        GROUP_NAME,
        CONSUMER_NAME,
        "COUNT",
        "10",
        "BLOCK",
        "2000",
        "STREAMS",
        CHECKS_STREAM_NAME,
        ERRORS_STREAM_NAME,
        ">",
        ">"
      );

      if (!streams || streams.length === 0) {
        continue;
      }

      for (const [streamName, entries] of streams as any[]) {
        for (const entry of entries as any[]) {
          const [entryId, fields] = entry;
          let payloadStr = "";

          for (let i = 0; i < fields.length; i += 2) {
            if (fields[i] === "payload") {
              payloadStr = fields[i + 1];
            }
          }

          if (!payloadStr) {
            logger.warn({ entryId, streamName }, "Stream entry has no payload field, acknowledging to clear it");
            await redis.xack(streamName, GROUP_NAME, entryId);
            continue;
          }

          try {
            const raw = JSON.parse(payloadStr);

            if (streamName === CHECKS_STREAM_NAME) {
              const validated = checkResultSchema.parse(raw);
              await checksRepository.insertCheck(validated);
              await redis.xack(CHECKS_STREAM_NAME, GROUP_NAME, entryId);
              logger.info({ serviceId: validated.serviceId, entryId, success: validated.success }, "Successfully ingested check result");

              // Evaluate alert rules for this service
              await evaluateRulesForService(validated.serviceId);

              // REDIS PUB/SUB BRIDGE: Publish status change event to Redis Pub/Sub so API server can re-emit over WebSockets
              try {
                const pubSubPayload = {
                  serviceId: validated.serviceId,
                  checkedAt: validated.checkedAt,
                  success: validated.success,
                  statusCode: validated.statusCode,
                  latencyMs: validated.latencyMs,
                  errorMessage: validated.errorMessage,
                  timestamp: new Date().toISOString(),
                };
                await redis.publish("service:status_changed", JSON.stringify(pubSubPayload));
              } catch (pubSubError: any) {
                logger.error({ error: pubSubError, serviceId: validated.serviceId }, "Failed to publish Redis Pub/Sub status change event");
              }
            } else if (streamName === ERRORS_STREAM_NAME) {
              const serviceId = raw.serviceId;
              await redis.xack(ERRORS_STREAM_NAME, GROUP_NAME, entryId);
              logger.info({ serviceId, entryId }, "Ingested error event notification in worker");

              if (serviceId) {
                await evaluateRulesForService(serviceId);
              }
            }
          } catch (validationOrDbError) {
            logger.error({ error: validationOrDbError, entryId, streamName, payloadStr }, "Error processing stream item; acknowledging to prevent blocking");
            await redis.xack(streamName, GROUP_NAME, entryId);
          }
        }
      }
    } catch (error: any) {
      if (signal.aborted) {
        break;
      }
      logger.error({ error: error.message || error }, "Error encountered in worker queue consumer loop");
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
}
