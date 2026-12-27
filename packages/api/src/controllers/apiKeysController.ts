import { Response } from "express";
import { AuthenticatedUserRequest } from "../middlewares/requireAuth";
import * as apiKeysService from "../services/apiKeysService";

export async function listApiKeys(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  res.json(await apiKeysService.listApiKeys(req.params.serviceId));
}

export async function createApiKey(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  const created = await apiKeysService.createApiKey(req.user!.userId, req.params.serviceId, req.body);
  res.set("Cache-Control", "no-store").status(201).json(created);
}

export async function revokeApiKey(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  await apiKeysService.revokeApiKey(req.user!.userId, req.params.id);
  res.status(204).send();
}
