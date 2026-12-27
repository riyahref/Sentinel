import { Message, NotificationChannel, SendResult } from "./channelInterface";

const LONGEST_RETRY_AFTER_MS = 60 * 60 * 1000;

/** Slack reads these three as markup, so a service name could otherwise notify a whole channel. */
const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Seconds or a date. 0 when it is missing or unreadable. */
function readRetryAfter(value: string | null): number {
  const ms = value === null ? NaN : /^\d+$/.test(value.trim()) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isFinite(ms) ? Math.min(Math.max(ms, 0), LONGEST_RETRY_AFTER_MS) : 0;
}

export class SlackChannel implements NotificationChannel {
  constructor(private readonly timeoutMs = 10_000) {}

  /** Errors never contain the webhook URL, because it is a password. */
  async send(message: Message): Promise<SendResult> {
    const url = process.env.SLACK_WEBHOOK_URL;
    if (!url) {
      return { ok: false, permanent: true, error: "SLACK_WEBHOOK_URL is not set", retryAfterMs: 0 };
    }
    const fields = message.fields?.map((field) => ({ ...field, value: escape(field.value) }));
    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: escape(message.text), ...(fields && { attachments: [{ color: message.color, fields }] }) }),
        // Following one would repeat the request as a GET, and its 200 would look like a delivery.
        redirect: "manual",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      await response.body?.cancel();
    } catch (error) {
      const { name, cause } = error as { name?: string; cause?: { code?: unknown } };
      const reason =
        name === "TimeoutError"
          ? "Slack did not answer in time"
          : `Slack can't be reached${typeof cause?.code === "string" ? ` (${cause.code})` : ""}`;
      return { ok: false, permanent: false, error: reason, retryAfterMs: 0 };
    }
    if (response.ok) {
      return { ok: true };
    }
    return {
      ok: false,
      permanent: response.status !== 429 && response.status < 500,
      error: `Slack answered ${response.status}`,
      retryAfterMs: readRetryAfter(response.headers.get("retry-after")),
    };
  }
}
