import { Request, Response } from "express";
import { pageSchema } from "@sentinel/shared";
import { AuthenticatedRequest } from "../middlewares/apiKeyAuth";
import * as deploysService from "../services/deploysService";
import { parseQuery, sendPage } from "./queries";

export async function createDeploy(req: AuthenticatedRequest, res: Response): Promise<void> {
  const { deploy, isNew } = await deploysService.createDeploy(req.service!.id, req.body);
  res.status(isNew ? 201 : 200).json(deploy);
}

export async function listDeploys(req: Request, res: Response): Promise<void> {
  sendPage(res, await deploysService.listDeploys(req.params.serviceId, parseQuery(pageSchema, req)));
}
