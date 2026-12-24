import { NextFunction, Request, Response } from "express";
import { isDatabaseUnavailable } from "../config/db";
import { logger } from "../config/logger";
import { AppError, PayloadTooLargeError, RateLimitedError, UnavailableError, ValidationError } from "../utils/errors";

/** Postgres rejected the value itself: a zero byte in text or JSON, or a date it can't represent. */
const UNSTORABLE_VALUE_CODES = new Set(["22021", "22P05", "22007", "22008"]);

/** Turns errors raised by libraries into the ones in the API contract. */
function toAppError(error: unknown): AppError | null {
  if (error instanceof AppError) {
    return error;
  }
  if (isDatabaseUnavailable(error)) {
    return new UnavailableError("The database is unavailable. Try again shortly");
  }
  const { status, code, type } = (error ?? {}) as { status?: unknown; code?: unknown; type?: unknown };
  if (typeof code === "string" && UNSTORABLE_VALUE_CODES.has(code)) {
    return new ValidationError("The request contains a value that can't be stored");
  }
  // Express and its body parser set a status on errors caused by the request.
  if (status === 413) {
    return new PayloadTooLargeError("Request body is too large");
  }
  if (typeof status === "number" && status >= 400 && status < 500) {
    return new ValidationError(type === "entity.parse.failed" ? "Request body is not valid JSON" : "Malformed request");
  }
  return null;
}

export function errorHandler(
  error: unknown,
  _req: Request,
  res: Response,
  next: NextFunction
) {
  if (res.headersSent) {
    return next(error);
  }
  const { requestId } = res.locals;
  const known = toAppError(error);

  if (!known) {
    logger.error({ err: error, requestId }, "Unhandled error");
  } else if (known.statusCode >= 500) {
    logger.error({ code: known.code, reason: error instanceof Error ? error.message : undefined, requestId }, known.message);
  }

  if (known instanceof RateLimitedError) {
    res.setHeader("Retry-After", known.retryAfterSeconds);
  }

  return res.status(known?.statusCode ?? 500).json({
    error: {
      code: known?.code ?? "INTERNAL_SERVER_ERROR",
      message: known?.message ?? "Internal server error",
      ...(known?.details !== undefined && { details: known.details }),
      requestId,
    },
  });
}
