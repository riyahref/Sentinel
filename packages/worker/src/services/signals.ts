import { CHECKS_STREAM_NAME, ERRORS_STREAM_NAME, NOTIFICATIONS_STREAM_NAME } from "@sentinel/shared";
import { STREAM_MAX_LENGTH, apiStatsKey, deadLetterStream, usedTodayPercent } from "@sentinel/platform";
import { pool } from "../config/db";
import { env } from "../config/env";
import { redis } from "../config/redis";
import * as health from "../repositories/healthRepository";

const MINUTE_MS = 60_000;
const API_WINDOW_MINUTES = 5;
/** Below this, a single failed request on a quiet installation would be more than 1 percent. */
const API_MIN_ERRORS = 5;

const STREAMS = [
  { name: CHECKS_STREAM_NAME, group: "worker-group" },
  { name: ERRORS_STREAM_NAME, group: "worker-group" },
  { name: NOTIFICATIONS_STREAM_NAME, group: "notifier-group" },
];

export interface Signal {
  name: string;
  /** Null when there is nothing to measure. */
  value: number | null;
  breached: boolean;
  /** How long it must be breached before it alerts. */
  forMs: number;
  /** Something that happened rather than a condition: every new one alerts, and there is no end. */
  isEvent?: boolean;
  text: string;
}

const timeOf = (id: string) => Number(id.split("-")[0]);

/** Age of the oldest message that its consumer group hasn't finished, read or not. */
async function oldestWaitingSeconds({ name, group }: (typeof STREAMS)[number]): Promise<number> {
  if (!(await redis.exists(name))) return 0;
  const groups = (await redis.xinfo("GROUPS", name)) as Array<Array<string | number | null>>;
  const info = groups.find((fields) => fields[fields.indexOf("name") + 1] === group);
  if (!info) return 0;
  const lastDelivered = info[info.indexOf("last-delivered-id") + 1] as string;
  const [pending, unread] = await Promise.all([
    redis.xpending(name, group) as Promise<[number, string | null, ...unknown[]]>,
    redis.xrange(name, `(${lastDelivered}`, "+", "COUNT", 1),
  ]);
  const times = [...(pending[1] ? [timeOf(pending[1])] : []), ...unread.map(([id]) => timeOf(id))];
  return times.length === 0 ? 0 : Math.max(0, (Date.now() - Math.min(...times)) / 1000);
}

async function countNewDeadLetters(since: Date): Promise<number> {
  const counts = await Promise.all(
    STREAMS.map(async ({ name }) => (await redis.xrange(deadLetterStream(name), since.getTime() + 1, "+", "COUNT", 1000)).length)
  );
  return counts.reduce((sum, count) => sum + count, 0);
}

/** Share of failed requests in the last full minutes. */
async function apiErrorRate(): Promise<{ percent: number; errors: number }> {
  const now = Math.floor(Date.now() / MINUTE_MS);
  const minutes = await Promise.all(
    Array.from({ length: API_WINDOW_MINUTES }, (_, n) => redis.hmget(apiStatsKey(now - 1 - n), "requests", "errors"))
  );
  const sum = (column: number) => minutes.reduce((total, values) => total + Number(values[column] ?? 0), 0);
  const [requests, errors] = [sum(0), sum(1)];
  return { percent: requests === 0 ? 0 : (100 * errors) / requests, errors };
}

/** The table in SECURITY_AND_RELIABILITY_DESIGN.md, section 5. */
export async function measureSignals(deadSince: Date): Promise<Signal[]> {
  const [scheduleDelay, waiting, lengths, deadJobs, deadLetters, notificationDelay, api, backupAge, aiQuota] = await Promise.all([
    health.getScheduleDelaySeconds(pool),
    Promise.all(STREAMS.map(oldestWaitingSeconds)),
    Promise.all(STREAMS.map(({ name }) => redis.xlen(name))),
    health.countDeadJobs(pool, deadSince),
    countNewDeadLetters(deadSince),
    health.getNotificationDelaySeconds(pool),
    apiErrorRate(),
    health.getBackupAgeHours(pool),
    usedTodayPercent(pool, env.aiLimits),
  ]);
  const above = (value: number | null, limit: number) => value !== null && value > limit;
  const oldest = Math.max(...waiting);
  const fill = (100 * Math.max(...lengths)) / STREAM_MAX_LENGTH;
  const round = (value: number | null) => Math.round(value ?? 0);

  return [
    {
      name: "Late checks", value: scheduleDelay, breached: above(scheduleDelay, 15), forMs: 5 * MINUTE_MS,
      text: `Checks start ${round(scheduleDelay)}s late (p95, limit 15s). Is the collector running, and does it keep up?`,
    },
    {
      name: "Messages waiting", value: oldest, breached: oldest > 120, forMs: 0,
      text: `The oldest unfinished message in Redis is ${round(oldest)}s old (limit 120s). Do the worker and notifier keep up?`,
    },
    {
      name: "Stream filling up", value: fill, breached: fill > 50, forMs: 0,
      text: `A Redis stream is ${round(fill)}% full (limit 50%). At 100% the oldest messages are dropped.`,
    },
    {
      name: "Failed for good", value: deadJobs + deadLetters, breached: deadJobs + deadLetters > 0, forMs: 0, isEvent: true,
      text: `${deadLetters} messages and ${deadJobs} jobs were given up. The upgrade notes say how to look at them and repeat them.`,
    },
    {
      name: "Slow notifications", value: notificationDelay, breached: above(notificationDelay, 60), forMs: 0,
      text: `Notifications take ${round(notificationDelay)}s (p95, limit 60s). Is the notifier running, and does Slack answer?`,
    },
    {
      name: "API errors", value: api.percent, breached: api.percent > 1 && api.errors >= API_MIN_ERRORS, forMs: 0,
      text: `${api.percent.toFixed(1)}% of the API's requests failed in the last 5 minutes (${api.errors} errors, limit 1%).`,
    },
    {
      name: "Backup overdue", value: backupAge, breached: above(backupAge, 26), forMs: 0,
      text: `The last recorded backup is ${round(backupAge)} hours old (limit 26).`,
    },
    {
      name: "AI quota", value: aiQuota, breached: above(aiQuota, 80), forMs: 0,
      text: `AI investigations used ${round(aiQuota)}% of the limit for 24 hours (alert at 80%). At the limit, incidents get the analysis of fixed rules only.`,
    },
  ];
}
