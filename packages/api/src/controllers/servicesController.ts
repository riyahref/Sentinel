import { Response } from "express";
import { AuthenticatedUserRequest } from "../middlewares/requireAuth";
import * as servicesService from "../services/servicesService";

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
