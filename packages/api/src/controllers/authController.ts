import { Request, Response } from "express";
import * as accountsService from "../services/accountsService";
import * as authService from "../services/authService";
import { AuthenticatedUserRequest } from "../middlewares/requireAuth";

export async function login(req: Request, res: Response): Promise<void> {
  const result = await authService.login(req.body);
  res.status(200).json(result);
}

export async function refresh(req: Request, res: Response): Promise<void> {
  const result = await authService.refresh(req.body);
  res.status(200).json(result);
}

export async function changePassword(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  await accountsService.changePassword(req.user!.userId, req.body);
  res.status(204).send();
}

export async function me(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  res.status(200).json({ user: await authService.getCurrentUser(req.user!.userId) });
}
