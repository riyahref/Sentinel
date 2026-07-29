import { CreateAlertRuleInput, UpdateAlertRuleInput } from "@sentinel/shared";
import * as alertRulesRepository from "../repositories/alertRulesRepository";

export function createAlertRule(serviceId: string, input: CreateAlertRuleInput) {
  return alertRulesRepository.createAlertRule(serviceId, input);
}

export function getAlertRulesForService(serviceId: string) {
  return alertRulesRepository.getAlertRulesForService(serviceId);
}

export function getAlertRuleById(id: string) {
  return alertRulesRepository.getAlertRuleById(id);
}

export function updateAlertRule(id: string, input: UpdateAlertRuleInput) {
  return alertRulesRepository.updateAlertRule(id, input);
}

export function deleteAlertRule(id: string) {
  return alertRulesRepository.deleteAlertRule(id);
}
