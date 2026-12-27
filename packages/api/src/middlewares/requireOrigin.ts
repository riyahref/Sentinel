import { NextFunction, Request, Response } from "express";
import { isAllowedOrigin } from "../config/origins";
import { ForbiddenError } from "../utils/errors";

/** For requests that a cookie alone authenticates. Browsers always send Origin with them. */
export function requireOrigin(req: Request, _res: Response, next: NextFunction): void {
  next(isAllowedOrigin(req.get("Origin")) ? undefined : new ForbiddenError("This origin is not allowed"));
}
