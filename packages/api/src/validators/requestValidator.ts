import { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { ValidationError } from "../utils/errors";

// Any UUID Postgres accepts, whatever its version bits say.
const idSchema = z.guid();

const rangeSchema = z.enum(["1h", "24h", "7d", "30d"]).optional();

export function validateId(name: string) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    next(idSchema.safeParse(req.params[name]).success ? undefined : new ValidationError(`${name} must be a UUID`));
  };
}

/** Replaces the body by the parsed one, so unknown fields never reach a service. */
export function validateBody(schema: z.ZodType) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      next(new ValidationError("Invalid request body", z.flattenError(result.error)));
      return;
    }
    req.body = result.data;
    next();
  };
}

export function validateRange(req: Request, _res: Response, next: NextFunction): void {
  next(
    rangeSchema.safeParse(req.query.range).success
      ? undefined
      : new ValidationError("range must be one of 1h, 24h, 7d, 30d")
  );
}
