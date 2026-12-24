import {
  CHECKS_STREAM_NAME, CheckResultInput, ERRORS_STREAM_NAME, INCIDENT_CHANGED_CHANNEL, IncidentChange, STATUS_CHANGED_CHANNEL,
  checkResultSchema,
} from "@sentinel/shared";
import {
  Counter, Histogram, PoisonMessageError, StreamConsumer, StreamConsumerOptions, StreamMessage, consumerName, describeError, isTransientDatabaseError,
} from "@sentinel/platform";
import { z } from "zod";
import { pool } from "../config/db";
import { redis } from "../config/redis";
import { logger } from "../config/logger";
import { evaluateRulesForService } from "./alertService";
import { ingestCheck } from "./ingestionService";

const GROUP_NAME = "worker-group";

const storeDelay = new Histogram({
  name: "sentinel_check_store_delay_seconds",
  help: "Time from the end of a check until it was stored",
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 15, 60, 300],
});
const incidentChanges = new Counter({ name: "sentinel_incident_changes_total", help: "Opened and resolved incidents", labelNames: ["status"] });
const deadLetters = new Counter({ name: "sentinel_dead_letters_total", help: "Messages given up", labelNames: ["stream"] });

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
async function publish(channel: string, update: { serviceId: string }): Promise<void> {
  try {
    await redis.publish(channel, JSON.stringify(update));
  } catch (error) {
    logger.error({ error: describeError(error), channel, serviceId: update.serviceId }, "Failed to publish an update");
  }
}

function publishStatus({ serviceId, checkedAt, success, statusCode, latencyMs, errorMessage }: CheckResultInput): Promise<void> {
  const timestamp = new Date().toISOString();
  const update = { serviceId, checkedAt, success, statusCode, latencyMs, errorMessage, timestamp };
  return publish(STATUS_CHANGED_CHANNEL, update);
}

/** For the open dashboards, after the commit. */
export async function publishIncidents(changes: IncidentChange[]): Promise<void> {
  for (const change of changes) {
    incidentChanges.inc({ status: change.status });
    await publish(INCIDENT_CHANGED_CHANNEL, change);
  }
}

async function handle({ stream, payload }: StreamMessage): Promise<void> {
  if (stream === ERRORS_STREAM_NAME) {
    await publishIncidents(await evaluateRulesForService(parse(errorTriggerSchema, payload).serviceId));
    return;
  }
  const check = parse(checkResultSchema, payload);
  const { stored, incidents } = await ingestCheck(check);
  if (stored) {
    storeDelay.observe(Math.max(0, Date.now() - Date.parse(check.checkedAt)) / 1000);
    await publishStatus(check);
    await publishIncidents(incidents);
  }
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
    onDeadLetter: (stream) => deadLetters.inc({ stream }),
    logger,
    ...options,
  }).run(signal);
}
