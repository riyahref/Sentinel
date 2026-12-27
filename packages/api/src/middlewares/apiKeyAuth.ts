import { Request, Response, NextFunction } from "express";
import { ApiKeyScope } from "@sentinel/shared";
import { AppError } from "../utils/errors";
import { findServiceByApiKey } from "../repositories/apiKeysRepository";
import { ServiceRow } from "../repositories/servicesRepository";
import { hashApiKey } from "../utils/crypto";

export interface AuthenticatedRequest extends Request {
  service?: ServiceRow;
}

/** The key must have the scope. One without it is as good as no key, so the answer doesn't say which. */
export const apiKeyAuth = (scope: ApiKeyScope) => async (req: AuthenticatedRequest, _res: Response, next: NextFunction): Promise<void> => {
  try {
    const apiKey = req.header("X-Sentinel-Key");

    if (!apiKey) {
      throw new AppError("API key is required", 401, "UNAUTHORIZED");
    }

    const hashed = hashApiKey(apiKey);
    const service = await findServiceByApiKey(hashed, scope);

    if (!service) {
      throw new AppError("Invalid API key", 401, "UNAUTHORIZED");
    }

    req.service = service;
    next();
  } catch (error) {
    next(error);
  }
};
