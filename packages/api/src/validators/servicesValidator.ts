import { createServiceSchema, updateServiceSchema } from "@sentinel/shared";
import { NextFunction, Request, Response } from "express";
import { ValidationError } from "../utils/errors";
import { validateBody } from "./requestValidator";

export function validateCreateService(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  const result = createServiceSchema.safeParse(req.body);

  if (!result.success) {
    next(new ValidationError("Invalid request body", result.error.flatten()));
    return;
  }

  req.body = result.data;
  next();
}

export const validateUpdateService = validateBody(updateServiceSchema);
