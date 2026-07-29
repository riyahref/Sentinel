import { Request, Response, NextFunction } from "express";
import { createAlertRuleSchema, updateAlertRuleSchema } from "@sentinel/shared";

export function validateCreateAlertRule(req: Request, res: Response, next: NextFunction): void {
  const result = createAlertRuleSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({
      error: "Validation failed",
      details: result.error.format(),
    });
    return;
  }
  req.body = result.data;
  next();
}

export function validateUpdateAlertRule(req: Request, res: Response, next: NextFunction): void {
  const result = updateAlertRuleSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({
      error: "Validation failed",
      details: result.error.format(),
    });
    return;
  }
  req.body = result.data;
  next();
}
