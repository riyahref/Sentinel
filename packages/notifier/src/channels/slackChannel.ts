import { NotificationChannel, NotificationPayload } from "./channelInterface";
import { logger } from "../config/logger";
import { env } from "../config/env";

export class SlackChannel implements NotificationChannel {
  name = "Slack";

  async send(payload: NotificationPayload): Promise<void> {
    const webhookUrl = env.SLACK_WEBHOOK_URL || process.env.SLACK_WEBHOOK_URL;

    if (!webhookUrl) {
      logger.warn(
        { payload },
        "SlackChannel: SLACK_WEBHOOK_URL not configured. Notification logged instead of posted to Slack."
      );
      return;
    }

    const isBreach = payload.event === "incident_opened";
    const emoji = isBreach ? "🚨" : "✅";
    const color = isBreach ? "#FF0000" : "#36a64f";
    const titleText = isBreach
      ? `INCIDENT ALERT: ${payload.serviceName || payload.serviceId}`
      : `INCIDENT RECOVERED: ${payload.serviceName || payload.serviceId}`;

    const body = {
      text: `${emoji} *[SENTINEL]* ${titleText}`,
      attachments: [
        {
          color,
          fields: [
            { title: "Status", value: payload.event, short: true },
            { title: "Service", value: payload.serviceName || payload.serviceId, short: true },
            { title: "Summary", value: payload.summary, short: false },
            { title: "Incident ID", value: payload.incidentId, short: true },
            { title: "Time", value: payload.timestamp, short: true },
          ],
        },
      ],
    };

    try {
      const response = await fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const text = await response.text();
        logger.error({ status: response.status, body: text }, "Failed to send Slack webhook notification");
      } else {
        logger.info({ incidentId: payload.incidentId, event: payload.event }, "Slack webhook notification sent successfully");
      }
    } catch (err: any) {
      logger.error({ error: err.message || err }, "Error posting to Slack webhook");
    }
  }
}
