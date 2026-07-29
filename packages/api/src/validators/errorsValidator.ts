import { errorEventSchema } from "@sentinel/shared";
import { NextFunction, Request, Response } from "express";
import { ValidationError } from "../utils/errors";

export function validateCreateError(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  const result = errorEventSchema.safeParse(req.body);

  if (!result.success) {
    next(new ValidationError("Invalid request body", result.error.flatten()));
    return;
  }

  req.body = result.data;
  next();
}
