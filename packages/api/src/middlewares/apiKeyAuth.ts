import { Request, Response, NextFunction } from "express";
import { AppError } from "../utils/errors";
import { findServiceByApiKeyHash, ServiceRow } from "../repositories/servicesRepository";
import { hashApiKey } from "../utils/crypto";

export interface AuthenticatedRequest extends Request {
  service?: ServiceRow;
}

export async function apiKeyAuth(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const apiKey = req.header("X-Sentinel-Key");

    if (!apiKey) {
      throw new AppError("API key is required", 401, "UNAUTHORIZED");
    }

    const hashed = hashApiKey(apiKey);
    const service = await findServiceByApiKeyHash(hashed);

    if (!service) {
      throw new AppError("Invalid API key", 401, "UNAUTHORIZED");
    }

    req.service = service;
    next();
  } catch (error) {
    next(error);
  }
}
