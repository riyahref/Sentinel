import { Response } from "express";
import { AuthenticatedUserRequest } from "../middlewares/requireAuth";
import * as accountsService from "../services/accountsService";

export async function listUsers(_req: AuthenticatedUserRequest, res: Response): Promise<void> {
  res.json(await accountsService.listAccounts());
}

export async function createUser(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  res.status(201).json(await accountsService.createAccount(req.user!.userId, req.body));
}

export async function updateUser(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  res.json(await accountsService.updateAccount(req.user!.userId, req.params.id, req.body));
}
