import { Request, Response } from "express";
import { listIncidentsSchema } from "@sentinel/shared";
import { z } from "zod";
import { AuthenticatedUserRequest } from "../middlewares/requireAuth";
import * as incidentsService from "../services/incidentsService";
import { ValidationError } from "../utils/errors";

export async function getIncidentsForService(req: Request, res: Response): Promise<void> {
  const { serviceId } = req.params;
  const incidents = await incidentsService.getIncidentsForService(serviceId);
  res.json(incidents);
}

export async function listIncidents(req: Request, res: Response): Promise<void> {
  const filter = listIncidentsSchema.safeParse(req.query);
  if (!filter.success) {
    throw new ValidationError("Invalid query", z.flattenError(filter.error));
  }
  const { incidents, nextCursor } = await incidentsService.listIncidents(filter.data);
  if (nextCursor) {
    res.set("X-Next-Cursor", nextCursor);
  }
  res.json(incidents);
}

export async function getIncident(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  res.json(await incidentsService.getIncident(req.params.id, req.user!.role));
}

export async function acknowledgeIncident(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  res.json(await incidentsService.acknowledgeIncident(req.user!.userId, req.user!.role, req.params.id));
}

export async function confirmCause(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  res.json(await incidentsService.confirmCause(req.user!.userId, req.user!.role, req.params.id, req.body));
}
