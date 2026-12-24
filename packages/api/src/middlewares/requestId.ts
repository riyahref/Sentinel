import { randomUUID } from "crypto";
import { NextFunction, Request, Response } from "express";

/** Always generated here: a value from the caller could forge or confuse log entries. */
export function requestId(_req: Request, res: Response, next: NextFunction): void {
  res.locals.requestId = randomUUID();
  res.setHeader("X-Request-Id", res.locals.requestId);
  next();
}
