import { changePasswordSchema, loginSchema, refreshSchema } from "@sentinel/shared";
import { NextFunction, Request, Response } from "express";
import { ValidationError } from "../utils/errors";

export function validateLogin(req: Request, _res: Response, next: NextFunction): void {
  const result = loginSchema.safeParse(req.body);
  if (!result.success) {
    next(new ValidationError("Invalid login input", result.error.flatten()));
    return;
  }
  req.body = result.data;
  next();
}

export function validateChangePassword(req: Request, _res: Response, next: NextFunction): void {
  const result = changePasswordSchema.safeParse(req.body);
  if (!result.success) {
    next(new ValidationError("Invalid request body", result.error.flatten()));
    return;
  }
  req.body = result.data;
  next();
}

export function validateRefresh(req: Request, _res: Response, next: NextFunction): void {
  const result = refreshSchema.safeParse(req.body);
  if (!result.success) {
    next(new ValidationError("Invalid refresh input", result.error.flatten()));
    return;
  }
  req.body = result.data;
  next();
}
