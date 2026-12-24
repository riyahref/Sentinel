import { Request, Response } from "express";
import { AuthenticatedUserRequest } from "../middlewares/requireAuth";
import * as alertRulesService from "../services/alertRulesService";

export async function createAlertRule(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  const { serviceId } = req.params;
  const alertRule = await alertRulesService.createAlertRule(req.user!.userId, serviceId, req.body);
  res.status(201).json(alertRule);
}

export async function getAlertRulesForService(req: Request, res: Response): Promise<void> {
  const { serviceId } = req.params;
  const alertRules = await alertRulesService.getAlertRulesForService(serviceId);
  res.json(alertRules);
}

export async function getAlertRuleById(req: Request, res: Response): Promise<void> {
  res.json(await alertRulesService.getAlertRuleById(req.params.id));
}

export async function updateAlertRule(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  res.json(await alertRulesService.updateAlertRule(req.user!.userId, req.params.id, req.body));
}

export async function deleteAlertRule(req: AuthenticatedUserRequest, res: Response): Promise<void> {
  await alertRulesService.deleteAlertRule(req.user!.userId, req.params.id);
  res.status(204).send();
}
