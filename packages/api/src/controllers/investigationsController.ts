import { Request, Response } from "express";
import { pageSchema } from "@sentinel/shared";
import { AuthenticatedUserRequest } from "../middlewares/requireAuth";
import * as investigationsService from "../services/investigationsService";
import { parseQuery, sendPage } from "./queries";

export async function listInvestigations(req: Request, res: Response): Promise<void> {
  sendPage(res, await investigationsService.listInvestigations(req.params.id, parseQuery(pageSchema, req)));
}

export async function requestInvestigation(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  const { investigation, isNew } = await investigationsService.requestInvestigation(req.user!.userId, req.params.id);
  res.status(isNew ? 202 : 200).json(investigation);
}

export async function getInvestigation(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  res.json(await investigationsService.getInvestigation(req.params.id, req.user!.role));
}

export async function setFeedback(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  res.json(await investigationsService.setFeedback(req.user!.userId, req.user!.role, req.params.id, req.body));
}
