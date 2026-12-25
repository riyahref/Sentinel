import { Request, Response } from "express";
import { AuthenticatedUserRequest } from "../middlewares/requireAuth";
import * as dependenciesService from "../services/dependenciesService";

export async function listDependencies(req: Request, res: Response): Promise<void> {
  res.json(await dependenciesService.listDependencies(req.params.serviceId));
}

export async function setDependencies(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  res.json(await dependenciesService.setDependencies(req.user!.userId, req.params.serviceId, req.body.dependsOn));
}
