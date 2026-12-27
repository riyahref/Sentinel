import { Response } from "express";
import { z } from "zod";
import { AuthenticatedUserRequest } from "../middlewares/requireAuth";
import * as metricsService from "../services/metricsService";
import * as servicesService from "../services/servicesService";
import { parseQuery } from "./queries";

const metricsQuery = z.object({ range: z.enum(["24h", "7d", "30d"]).default("24h") });

export async function createService(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  const service = await servicesService.createService(req.user!.userId, req.body);
  res.status(201).json(service);
}

export async function listServices(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  const services = await servicesService.listServices(req.user!.role);
  res.status(200).json(services);
}

export async function getServiceDetails(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  res.status(200).json(await servicesService.getServiceDetails(req.params.id, req.user!.role));
}

export async function getDailyMetrics(_req: AuthenticatedUserRequest, res: Response): Promise<void> {
  res.status(200).json(await metricsService.getDaily());
}

export async function getServiceMetrics(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  const { range } = parseQuery(metricsQuery, req);
  res.status(200).json(await metricsService.getMetrics(req.params.id, range));
}

export async function updateService(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  res.status(200).json(await servicesService.updateService(req.user!.userId, req.params.id, req.body));
}

export async function deleteService(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  await servicesService.deleteService(req.user!.userId, req.params.id);
  res.status(204).send();
}
