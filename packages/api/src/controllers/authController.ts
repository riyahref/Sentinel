import { Request, Response } from "express";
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

export async function me(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  res.status(200).json({ user: req.user });
}
