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
  const { id } = req.params;
  const alertRule = await alertRulesService.getAlertRuleById(id);
  if (!alertRule) {
    res.status(404).json({ error: "Alert rule not found" });
    return;
  }
  res.json(alertRule);
}

export async function updateAlertRule(req: Request, res: Response): Promise<void> {
  const { id } = req.params;
  const updated = await alertRulesService.updateAlertRule(id, req.body);
  if (!updated) {
    res.status(404).json({ error: "Alert rule not found" });
    return;
  }
  res.json(updated);
}

export async function deleteAlertRule(req: Request, res: Response): Promise<void> {
  const { id } = req.params;
  const success = await alertRulesService.deleteAlertRule(id);
  if (!success) {
    res.status(404).json({ error: "Alert rule not found" });
    return;
  }
  res.status(204).send();
}
