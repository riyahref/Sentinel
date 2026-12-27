import { Request, Response } from "express";
import { listRunbooksSchema } from "@sentinel/shared";
import { AuthenticatedUserRequest } from "../middlewares/requireAuth";
import * as runbooksService from "../services/runbooksService";
import { parseQuery, sendPage } from "./queries";

export async function listRunbooks(req: Request, res: Response): Promise<void> {
  sendPage(res, await runbooksService.listRunbooks(parseQuery(listRunbooksSchema, req)));
}

export async function getRunbook(req: Request, res: Response): Promise<void> {
  res.json(await runbooksService.getRunbook(req.params.id));
}

export async function createRunbook(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  res.status(201).json(await runbooksService.createRunbook(req.user!.userId, req.body));
}

export async function updateRunbook(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  res.json(await runbooksService.updateRunbook(req.user!.userId, req.params.id, req.body));
}

export async function deleteRunbook(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  await runbooksService.deleteRunbook(req.user!.userId, req.params.id);
  res.status(204).send();
}
