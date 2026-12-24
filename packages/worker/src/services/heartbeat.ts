import { describeError } from "@sentinel/platform";
import { pool } from "../config/db";
import { logger } from "../config/logger";
import { isPipelineAlive } from "../repositories/healthRepository";

/**
 * Tells a monitoring service outside this server that Sentinel works. When the calls stop, that
 * service raises the alarm, so silence is the signal here. The URL is a secret and never logged.
 */
export async function sendHeartbeat(url: string | undefined): Promise<void> {
  if (!url) return;
  if (!(await isPipelineAlive(pool))) {
    logger.error("No heartbeat: checks or notifications have stopped");
    return;
  }
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    await response.body?.cancel();
    if (!response.ok) logger.warn({ status: response.status }, "The heartbeat monitor refused a call");
  } catch (error) {
    const { name, cause } = error as { name?: string; cause?: { code?: string } };
    logger.warn({ error: cause?.code ?? name ?? describeError(null) }, "The heartbeat monitor can't be reached");
  }
}
