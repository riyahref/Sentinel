import http from "http";
import type { Logger } from "pino";
import { collectDefaultMetrics, register } from "prom-client";
import { pause } from "./time";

export { Counter, Gauge, Histogram } from "prom-client";

export interface OpsServerOptions {
  /** METRICS_PORT replaces it. */
  port: number;
  /** By name. Each rejects while that dependency is unavailable. */
  checks: Record<string, () => Promise<unknown>>;
  logger: Logger;
  timeoutMs?: number;
}

let hasDefaultMetrics = false;

/**
 * Serves /metrics and /readyz on a port of their own. Nothing publishes that port and nginx has no
 * route to it, because the answers are for operators only. Returns null when the port is taken: the
 * process then works without them.
 */
export async function startOpsServer({ port, checks, logger, timeoutMs = 2000 }: OpsServerOptions): Promise<http.Server | null> {
  if (!hasDefaultMetrics) {
    collectDefaultMetrics();
    hasDefaultMetrics = true;
  }
  const failedChecks = async () => {
    const results = await Promise.all(
      Object.entries(checks).map(async ([name, check]) => {
        const timeout = pause(timeoutMs).then(() => Promise.reject(new Error("Timed out")));
        return Promise.race([check(), timeout]).then(() => null, () => name);
      })
    );
    return results.filter((name) => name !== null);
  };
  const server = http.createServer(async (req, res) => {
    const path = req.method === "GET" ? req.url?.split("?")[0] : null;
    if (path === "/readyz") {
      const failed = await failedChecks();
      const status = failed.length === 0 ? "ready" : "unavailable";
      res.writeHead(failed.length === 0 ? 200 : 503, { "Content-Type": "application/json" }).end(JSON.stringify({ status, failed }));
    } else if (path === "/metrics") {
      res.writeHead(200, { "Content-Type": register.contentType }).end(await register.metrics());
    } else {
      res.writeHead(404).end();
    }
  });
  const chosen = Number(process.env.METRICS_PORT) || port;
  // Other containers must reach it in production. On a developer's machine nobody else should.
  const host = process.env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1";
  return new Promise((resolve) => {
    server.once("error", (error: NodeJS.ErrnoException) => {
      logger.warn({ port: chosen, code: error.code }, "No /metrics and /readyz, because their port can't be opened");
      resolve(null);
    });
    server.listen(chosen, host, () => {
      server.on("error", () => {});
      // A process that is done otherwise must not stay alive for its metrics.
      server.unref();
      resolve(server);
    });
  });
}
