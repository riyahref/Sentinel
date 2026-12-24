import { Request, Response } from "express";
import { listIssueEventsSchema, listIssuesSchema } from "@sentinel/shared";
import { z } from "zod";
import { AuthenticatedUserRequest } from "../middlewares/requireAuth";
import * as issuesService from "../services/issuesService";
import { ValidationError } from "../utils/errors";

function parseQuery<T>(schema: z.ZodType<T>, req: Request): T {
  const query = schema.safeParse(req.query);
  if (!query.success) {
    throw new ValidationError("Invalid query", z.flattenError(query.error));
  }
  return query.data;
}

function sendPage(res: Response, { rows, nextCursor }: { rows: unknown[]; nextCursor: string | null }): void {
  if (nextCursor) {
    res.set("X-Next-Cursor", nextCursor);
  }
  res.json(rows);
}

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
