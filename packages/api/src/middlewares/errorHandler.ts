import { NextFunction, Request, Response } from "express";
import { AppError } from "../utils/errors";
import { logger } from "../config/logger";

export function errorHandler(
  error: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
) {
  if (error instanceof AppError) {
    const payload: { error: { message: string; code: string; details?: unknown } } = {
      error: {
        message: error.message,
        code: error.code,
      },
    };

    if (error.details !== undefined) {
      payload.error.details = error.details;
    }

    return res.status(error.statusCode).json(payload);
  }

  logger.error({ err: error }, "Unhandled error");

  return res.status(500).json({
    error: {
      message: "Internal server error",
      code: "INTERNAL_SERVER_ERROR",
    },
  });
}
