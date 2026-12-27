import { NextFunction, Request, Response } from "express";
import { createAlertRuleSchema, updateAlertRuleSchema } from "@sentinel/shared";
import { ValidationError } from "../utils/errors";

export function validateCreateAlertRule(req: Request, _res: Response, next: NextFunction): void {
  const result = createAlertRuleSchema.safeParse(req.body);
  if (!result.success) {
    next(new ValidationError("Invalid request body", result.error.flatten()));
    return;
  }
  req.body = result.data;
  next();
}

export function validateUpdateAlertRule(req: Request, _res: Response, next: NextFunction): void {
  const result = updateAlertRuleSchema.safeParse(req.body);
  if (!result.success) {
    next(new ValidationError("Invalid request body", result.error.flatten()));
    return;
  }
  req.body = result.data;
  next();
}
