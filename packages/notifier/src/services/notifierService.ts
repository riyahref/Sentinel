import { NOTIFICATIONS_STREAM_NAME } from "@sentinel/shared";
import {
  Counter, Job, JobOutcome, JobRunner, JobRunnerOptions, NOTIFICATIONS_QUEUE, PoisonMessageError, Queryable, SettledJob, StreamConsumer,
  consumerName, enqueueJob, isTransientDatabaseError,
} from "@sentinel/platform";
import { z } from "zod";
import { Message, NotificationChannel, SendResult } from "../channels/channelInterface";
import { SlackChannel } from "../channels/slackChannel";
import { pool } from "../config/db";
import { logger } from "../config/logger";
import { redis } from "../config/redis";
import { IncidentToAnnounce, loadFinding, loadIncident, recordAttempt } from "../repositories/deliveriesRepository";
import { MessageBudget } from "./messageBudget";
import {
  IncidentEvent, findingMessage, incidentMessage, legacyMessage, selfAlertMessage, summaryMessage, testMessage, titleForSummary,
} from "./messages";

const notifications = new Counter({ name: "sentinel_notifications_total", help: "Attempts by result", labelNames: ["channel", "result"] });

const channel = z.string();
const legacySchema = z.object({
  event: z.string(),
  incidentId: z.string(),
  serviceId: z.string().optional(),
  serviceName: z.string().optional(),
  summary: z.string().optional(),
  timestamp: z.string().optional(),
});
const payloadSchema = z.discriminatedUnion("event", [
  z.object({ event: z.literal("opened"), channel, incidentId: z.guid() }),
  z.object({ event: z.literal("resolved"), channel, incidentId: z.guid() }),
  z.object({ event: z.literal("investigated"), channel, incidentId: z.guid(), investigationId: z.guid() }),
  z.object({ event: z.literal("test"), channel }),
  z.object({ event: z.literal("self_alert"), channel, name: z.string(), state: z.string(), text: z.string() }),
  z.object({ event: z.literal("legacy"), channel, message: legacySchema }),
]);

export interface NotifierOptions extends Partial<Pick<JobRunnerOptions, "retryDelayMs" | "pollMs">> {
  /** How long a "resolved" waits before it looks again whether its "opened" is out. */
  waitForOpenedMs?: number;
}

/** What one job needs: a message, or an outcome without any. */
type Step =
  | { outcome: JobOutcome }
  /** `events` are the incident events this message covers. */
  | { message: Message; title: string; events: string[] };

class Notifier {
  private readonly channels: Record<string, NotificationChannel> = { slack: new SlackChannel() };
  private readonly budgets = new Map<string, MessageBudget>();
  /** Which incident events the message of a running job covers. */
  private readonly covered = new Map<string, string[]>();

  constructor(private readonly waitForOpenedMs: number) {}

  private budget(name: string): MessageBudget {
    let budget = this.budgets.get(name);
    if (!budget) this.budgets.set(name, (budget = new MessageBudget()));
    return budget;
  }

  /** Single messages while the budget lasts. The last one becomes a summary of everything that is left. */
  plan(jobs: Job[]): ReturnType<NonNullable<JobRunnerOptions["plan"]>> {
    const groups: Job[][] = [];
    const postponed: Job[] = [];
    let delayMs = 0;
    const byChannel = new Map<string, Job[]>();
    for (const job of jobs) {
      const name = String(job.payload.channel);
      byChannel.set(name, [...(byChannel.get(name) ?? []), job]);
    }
    for (const [name, all] of byChannel) {
      const available = this.budget(name).available();
      if (available === 0) {
        postponed.push(...all);
        delayMs = Math.max(delayMs, this.budget(name).waitMs());
      } else if (all.length <= available) {
        groups.push(...all.map((job) => [job]));
      } else {
        groups.push(...all.slice(0, available - 1).map((job) => [job]), all.slice(available - 1));
      }
    }
    return { groups, postponed: { jobs: postponed, delayMs } };
  }

  private describeIncident(event: "opened" | "resolved", incident: IncidentToAnnounce | null): Step {
    if (!incident) {
      return { outcome: { status: "done" } };
    }
    const own = event === "opened" ? incident.openedDelivery : incident.resolvedDelivery;
    if (own === "sent") {
      // An earlier message has covered it.
      return { outcome: { status: "done" } };
    }
    if (event === "resolved" && incident.openedDelivery === "pending") {
      return { outcome: { status: "postponed", delayMs: this.waitForOpenedMs } };
    }
    const both = event === "opened" && incident.resolvedAt !== null;
    const kind: IncidentEvent = both ? "opened_and_resolved" : event;
    return {
      message: incidentMessage(kind, incident),
      title: titleForSummary(kind, incident),
      events: both ? ["opened", "resolved"] : [event],
    };
  }

  private async prepare(job: Job): Promise<Step> {
    const parsed = payloadSchema.safeParse(job.payload);
    if (!parsed.success || !this.channels[parsed.data.channel]) {
      return { outcome: { status: "failed", error: "Unknown kind of notification" } };
    }
    const payload = parsed.data;
    const single = (message: Message): Step => ({ message, title: message.text, events: [] });
    switch (payload.event) {
      case "opened":
      case "resolved":
        return this.describeIncident(payload.event, await loadIncident(pool, payload.incidentId, payload.channel));
      case "investigated": {
        const finding = await loadFinding(pool, payload.investigationId);
        return finding ? { message: findingMessage(finding), title: `Likely cause found: ${finding.serviceName}`, events: [] } : { outcome: { status: "done" } };
      }
      case "test":
        return single(testMessage());
      case "self_alert":
        return single(selfAlertMessage(payload));
      case "legacy":
        return single(legacyMessage(payload.message));
    }
  }

  async handle(jobs: Job[]): Promise<JobOutcome[]> {
    const steps = await Promise.all(jobs.map((job) => this.prepare(job)));
    const messages = steps.flatMap((step) => ("message" in step ? [step] : []));
    let sent: JobOutcome = { status: "done" };
    if (messages.length > 0) {
      const name = String(jobs[0].payload.channel);
      this.budget(name).use();
      const message = messages.length === 1 ? messages[0].message : summaryMessage(messages.map(({ title }) => title));
      sent = toOutcome(await this.channels[name].send(message));
      notifications.inc({ channel: name, result: sent.status });
    }
    return steps.map((step, i) => {
      if ("outcome" in step) return step.outcome;
      this.covered.set(jobs[i].id, step.events);
      return sent;
    });
  }

  /** Keeps the delivery in step with its job, so a failure shows on the incident. */
  async recordResult(db: Queryable, job: Job, { status, error }: SettledJob): Promise<void> {
    const { event, incidentId, channel: name } = job.payload as { event: string; incidentId?: string; channel: string };
    const events = this.covered.get(job.id) ?? [event];
    this.covered.delete(job.id);
    if (status === "dead") {
      logger.error({ jobId: job.id, incidentId, event, error }, "A notification failed for good");
    }
    if (incidentId && (event === "opened" || event === "resolved")) {
      const delivery = status === "done" ? "sent" : status === "dead" ? "failed" : "pending";
      // A combined message that failed leaves the "resolved" to its own job.
      await recordAttempt(db, { incidentId, channel: name, events: status === "done" ? events : [event] }, delivery, error);
    }
  }
}

function toOutcome(result: SendResult): JobOutcome {
  if (result.ok) return { status: "done" };
  return result.permanent
    ? { status: "failed", error: result.error }
    : { status: "retry", error: result.error, minDelayMs: result.retryAfterMs };
}

/** Turns messages of workers from before Phase 1 into jobs, so they get the same retries. Remove in the next release. */
function legacyConsumer(): StreamConsumer {
  return new StreamConsumer({
    redis,
    group: "notifier-group",
    consumer: consumerName("notifier"),
    streams: [NOTIFICATIONS_STREAM_NAME],
    logger,
    isTransient: isTransientDatabaseError,
    checkDependency: () => pool.query("SELECT 1"),
    handle: async ({ id, payload }) => {
      const message = legacySchema.safeParse(payload);
      if (!message.success) {
        throw new PoisonMessageError("Not a notification");
      }
      await enqueueJob(pool, {
        queue: NOTIFICATIONS_QUEUE,
        payload: { event: "legacy", channel: "slack", message: message.data },
        dedupeKey: `legacy:${id}`,
      });
    },
  });
}

/** Resolves after the signal aborts and the messages in progress are settled. */
export async function runNotifier(signal: AbortSignal, { waitForOpenedMs = 5000, ...options }: NotifierOptions = {}): Promise<void> {
  const notifier = new Notifier(waitForOpenedMs);
  const jobs = new JobRunner({
    pool,
    queue: NOTIFICATIONS_QUEUE,
    logger,
    batchSize: 100,
    plan: (claimed) => notifier.plan(claimed),
    handle: (group) => notifier.handle(group),
    onSettled: (db, job, result) => notifier.recordResult(db, job, result),
    ...options,
  });
  await Promise.all([jobs.run(signal), legacyConsumer().run(signal)]);
}
