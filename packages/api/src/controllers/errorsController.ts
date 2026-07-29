import { Request, Response } from "express";
import { AuthenticatedRequest } from "../middlewares/apiKeyAuth";
import * as errorsService from "../services/errorsService";
import { AppError } from "../utils/errors";

export async function createError(req: AuthenticatedRequest, res: Response): Promise<void> {
  const service = req.service;
  if (!service) {
    throw new AppError("Unauthorized", 401, "UNAUTHORIZED");
  }

  const errorEvent = await errorsService.createErrorEvent(service.id, req.body);
  res.status(201).json(errorEvent);
}

export async function getErrorsForService(req: Request, res: Response): Promise<void> {
  const { serviceId } = req.params;
  const range = req.query.range as string | undefined;
  const errors = await errorsService.getErrorsForService(serviceId, range);
  res.json(errors);
}
