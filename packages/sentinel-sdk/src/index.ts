import { Request, Response, NextFunction } from "express";

export interface SentinelSdkConfig {
  sentinelUrl?: string; // defaults to process.env.SENTINEL_URL or http://localhost:3000
  apiKey?: string;      // defaults to process.env.SENTINEL_API_KEY
  release?: string;     // the version of your app, defaults to process.env.SENTINEL_RELEASE
}

export function createSentinelMiddleware(config: SentinelSdkConfig = {}) {
  return function sentinelErrorMiddleware(
    err: any,
    req: Request,
    _res: Response,
    next: NextFunction
  ): void {
    // Pass the error to the next error handler in the chain so it does not block the application's responses.
    next(err);

    const sentinelUrl = config.sentinelUrl || process.env.SENTINEL_URL || "http://localhost:3000";
    const apiKey = config.apiKey || process.env.SENTINEL_API_KEY;

    if (!apiKey) {
      console.warn("Sentinel SDK: No API key configured. Skipping error reporting.");
      return;
    }

    const endpoint = `${sentinelUrl.replace(/\/$/, "")}/v1/errors`;
    const payload = {
      occurredAt: new Date().toISOString(),
      route: req.originalUrl || req.url || null,
      message: err instanceof Error ? err.message : String(err || "Unknown error"),
      stackTrace: err instanceof Error ? err.stack || null : null,
      // JSON leaves out what is undefined.
      release: config.release || process.env.SENTINEL_RELEASE || undefined,
      errorType: err instanceof Error && typeof err.name === "string" && err.name ? err.name : undefined,
    };

    fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Sentinel-Key": apiKey,
      },
      body: JSON.stringify(payload),
    })
      .then(async (response) => {
        if (!response.ok) {
          const body = await response.text();
          console.warn(`Sentinel SDK warning: Failed to report error to Sentinel (status ${response.status}): ${body}`);
        }
      })
      .catch((fetchError) => {
        console.warn("Sentinel SDK warning: Network/connection error reporting to Sentinel:", fetchError.message || fetchError);
      });
  };
}

export const sentinelErrorMiddleware = createSentinelMiddleware();
