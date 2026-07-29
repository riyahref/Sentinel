import { NOTIFICATIONS_STREAM_NAME } from "@sentinel/shared";
import { redis } from "../config/redis";
import { logger } from "../config/logger";
import { NotificationChannel, NotificationPayload } from "../channels/channelInterface";
import { SlackChannel } from "../channels/slackChannel";

const GROUP_NAME = "notifier-group";
const CONSUMER_NAME = `notifier-${Math.random().toString(36).substring(2, 10)}`;

const channels: NotificationChannel[] = [
  new SlackChannel(),
];

export async function initializeNotifierConsumerGroup(): Promise<void> {
  try {
    await redis.xgroup("CREATE", NOTIFICATIONS_STREAM_NAME, GROUP_NAME, "$", "MKSTREAM");
    logger.info({ stream: NOTIFICATIONS_STREAM_NAME, group: GROUP_NAME }, "Created Notifier Redis Stream consumer group");
  } catch (error: any) {
    if (error.message.includes("BUSYGROUP")) {
      logger.info({ stream: NOTIFICATIONS_STREAM_NAME, group: GROUP_NAME }, "Notifier Redis Stream consumer group already exists");
    } else {
      logger.error({ error }, "Failed to create Notifier Redis Stream consumer group");
      throw error;
    }
  }
}

export async function runNotifierLoop(signal: AbortSignal): Promise<void> {
  logger.info({ consumer: CONSUMER_NAME }, "Notifier loop started; waiting for notification jobs...");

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
        NOTIFICATIONS_STREAM_NAME,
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
            logger.warn({ entryId, streamName }, "Stream entry missing payload, acknowledging");
            await redis.xack(NOTIFICATIONS_STREAM_NAME, GROUP_NAME, entryId);
            continue;
          }

          try {
            const payload: NotificationPayload = JSON.parse(payloadStr);

            for (const channel of channels) {
              try {
                await channel.send(payload);
              } catch (channelError: any) {
                logger.error(
                  { channel: channel.name, error: channelError.message || channelError },
                  "Error dispatching notification to channel"
                );
              }
            }

            await redis.xack(NOTIFICATIONS_STREAM_NAME, GROUP_NAME, entryId);
            logger.info({ entryId, incidentId: payload.incidentId, event: payload.event }, "Notification job processed and ACKed");
          } catch (err: any) {
            logger.error({ error: err.message || err, entryId, payloadStr }, "Failed to process notification payload; ACKed to clear stream");
            await redis.xack(NOTIFICATIONS_STREAM_NAME, GROUP_NAME, entryId);
          }
        }
      }
    } catch (error: any) {
      if (signal.aborted) {
        break;
      }
      logger.error({ error: error.message || error }, "Error in notifier loop");
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
}
