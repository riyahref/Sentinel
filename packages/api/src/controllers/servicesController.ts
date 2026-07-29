import { Request, Response } from "express";
import * as servicesService from "../services/servicesService";

export async function createService(req: Request, res: Response): Promise<void> {
  const service = await servicesService.createService(req.body);
  res.status(201).json(service);
}

export async function listServices(_req: Request, res: Response): Promise<void> {
  const services = await servicesService.listServices();
  res.status(200).json(services);
}

export async function getServiceDetails(req: Request, res: Response): Promise<void> {
  const { id } = req.params;
  const service = await servicesService.getServiceDetails(id);
  if (!service) {
    res.status(404).json({ error: "Service not found" });
    return;
  }
  res.status(200).json(service);
}