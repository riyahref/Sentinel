import {
  AlertRuleType,
  CreateAlertRuleInput,
  UpdateAlertRuleInput,
  alertRuleConfigSchemas,
} from "@sentinel/shared";
import * as alertRulesRepository from "../repositories/alertRulesRepository";
import { NotFoundError, ValidationError } from "../utils/errors";

export async function createAlertRule(serviceId: string, input: CreateAlertRuleInput) {
  const rule = await alertRulesRepository.createAlertRule(serviceId, input);
  if (!rule) {
    throw new NotFoundError("Service not found");
  }
  return rule;
}

export function getAlertRulesForService(serviceId: string) {
  return alertRulesRepository.getAlertRulesForService(serviceId);
}

export async function getAlertRuleById(id: string) {
  const rule = await alertRulesRepository.getAlertRuleById(id);
  if (!rule) {
    throw new NotFoundError("Alert rule not found");
  }
  return rule;
}

/**
 * The stored config is only checked when it changes, so a rule from before the limits can still be
 * switched on or off.
 */
export async function updateAlertRule(id: string, input: UpdateAlertRuleInput) {
  const current = await getAlertRuleById(id);
  const type = input.type ?? (current.type as AlertRuleType);
  const changes = { ...input };

  if (input.config !== undefined) {
    const config = alertRuleConfigSchemas[type].safeParse(input.config);
    if (!config.success) {
      throw new ValidationError("Invalid request body", config.error.flatten());
    }
    changes.config = config.data;
  } else if (type !== current.type) {
    throw new ValidationError("Changing the type of a rule needs a config for the new type");
  }

  const updated = await alertRulesRepository.updateAlertRule(id, changes);
  if (!updated) {
    throw new NotFoundError("Alert rule not found");
  }
  return updated;
}

export async function deleteAlertRule(id: string): Promise<void> {
  if (!(await alertRulesRepository.deleteAlertRule(id))) {
    throw new NotFoundError("Alert rule not found");
  }
}
