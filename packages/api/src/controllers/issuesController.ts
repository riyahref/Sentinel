import { Request, Response } from "express";
import { listIssueEventsSchema, listIssuesSchema } from "@sentinel/shared";
import { AuthenticatedUserRequest } from "../middlewares/requireAuth";
import * as issuesService from "../services/issuesService";
import { parseQuery, sendPage } from "./queries";

export async function listIssues(req: Request, res: Response): Promise<void> {
  sendPage(res, await issuesService.listIssues(req.params.serviceId, parseQuery(listIssuesSchema, req)));
}

export async function getIssue(req: Request, res: Response): Promise<void> {
  res.json(await issuesService.getIssue(req.params.id));
}

export async function listEvents(req: Request, res: Response): Promise<void> {
  sendPage(res, await issuesService.listEvents(req.params.id, parseQuery(listIssueEventsSchema, req)));
}

export async function updateIssue(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  res.json(await issuesService.setStatus(req.user!.userId, req.params.id, req.body.status));
}
