import { CHECKS_STREAM_NAME, CheckResultInput, ERRORS_STREAM_NAME, checkResultSchema } from "@sentinel/shared";
import {
  PoisonMessageError, StreamConsumer, StreamConsumerOptions, StreamMessage, consumerName, describeError, isTransientDatabaseError,
} from "@sentinel/platform";
import { z } from "zod";
import { pool } from "../config/db";
import { redis } from "../config/redis";
import { logger } from "../config/logger";
import * as checksRepository from "../repositories/checksRepository";
import { evaluateRulesForService } from "./alertService";

const GROUP_NAME = "worker-group";
const STATUS_CHANNEL = "service:status_changed";

const errorTriggerSchema = z.object({ serviceId: z.guid() });

function parse<T>(schema: z.ZodType<T>, payload: unknown): T {
  const result = schema.safeParse(payload);
  if (!result.success) {
    const fields = result.error.issues.map((issue) => issue.path.join(".") || "payload");
    throw new PoisonMessageError(`Invalid fields: ${[...new Set(fields)].join(", ")}`);
  }
  return result.data;
}

/** For the open dashboards. Missing one is harmless, because they also load the current state. */
async function publishStatus(check: CheckResultInput): Promise<void> {
  try {
    const { serviceId, checkedAt, success, statusCode, latencyMs, errorMessage } = check;
    await redis.publish(
      STATUS_CHANNEL,
      JSON.stringify({ serviceId, checkedAt, success, statusCode, latencyMs, errorMessage, timestamp: new Date().toISOString() })
    );
  } catch (error) {
    logger.error({ error: describeError(error), serviceId: check.serviceId }, "Failed to publish a status change");
  }
}

async function handle({ stream, payload }: StreamMessage): Promise<void> {
  if (stream === ERRORS_STREAM_NAME) {
    await evaluateRulesForService(parse(errorTriggerSchema, payload).serviceId);
    return;
  }
  const check = parse(checkResultSchema, payload);
  await checksRepository.insertCheck(check);
  await evaluateRulesForService(check.serviceId);
  await publishStatus(check);
}

/** Many errors of one service in a row need only one evaluation. */
function batchKey({ stream, payload }: StreamMessage): string | null {
  const trigger = stream === ERRORS_STREAM_NAME ? errorTriggerSchema.safeParse(payload) : null;
  return trigger?.success ? trigger.data.serviceId : null;
}

export function runWorkerLoop(signal: AbortSignal, options: Partial<StreamConsumerOptions> = {}): Promise<void> {
  return new StreamConsumer({
    redis,
    group: GROUP_NAME,
    consumer: consumerName("worker"),
    streams: [CHECKS_STREAM_NAME, ERRORS_STREAM_NAME],
    handle,
    batchKey,
    isTransient: isTransientDatabaseError,
    checkDependency: () => pool.query("SELECT 1"),
    logger,
    ...options,
  }).run(signal);
}
