import { Request, Response } from "express";
import * as alertRulesService from "../services/alertRulesService";

export async function createAlertRule(req: Request, res: Response): Promise<void> {
  const { serviceId } = req.params;
  const alertRule = await alertRulesService.createAlertRule(serviceId, req.body);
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

export async function updateAlertRule(req: Request, res: Response): Promise<void> {
  res.json(await alertRulesService.updateAlertRule(req.params.id, req.body));
}

export async function deleteAlertRule(req: Request, res: Response): Promise<void> {
  await alertRulesService.deleteAlertRule(req.params.id);
  res.status(204).send();
}
