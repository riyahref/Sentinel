import {
  AlertRuleType,
  CreateAlertRuleInput,
  UpdateAlertRuleInput,
  alertRuleConfigSchemas,
} from "@sentinel/shared";
import { Queryable, withTransaction } from "../db/transaction";
import { recordAudit } from "../repositories/auditRepository";
import * as alertRulesRepository from "../repositories/alertRulesRepository";
import { AlertRuleRow } from "../repositories/alertRulesRepository";
import { NotFoundError, ValidationError } from "../utils/errors";

function recordRuleChange(db: Queryable, userId: string, action: string, rule: AlertRuleRow): Promise<void> {
  return recordAudit(db, {
    userId,
    action: `alert_rule.${action}`,
    targetType: "alert_rule",
    targetId: rule.id,
    detail: { serviceId: rule.service_id, type: rule.type, config: rule.config, enabled: rule.enabled },
  });
}

export function createAlertRule(userId: string, serviceId: string, input: CreateAlertRuleInput) {
  return withTransaction(async (db) => {
    const rule = await alertRulesRepository.createAlertRule(db, serviceId, input);
    if (!rule) {
      throw new NotFoundError("Service not found");
    }
    await recordRuleChange(db, userId, "created", rule);
    return rule;
  });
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
export async function updateAlertRule(userId: string, id: string, input: UpdateAlertRuleInput) {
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

  return withTransaction(async (db) => {
    const updated = await alertRulesRepository.updateAlertRule(db, id, changes);
    if (!updated) {
      throw new NotFoundError("Alert rule not found");
    }
    await recordRuleChange(db, userId, "updated", updated);
    return updated;
  });
}

export async function deleteAlertRule(userId: string, id: string): Promise<void> {
  await withTransaction(async (db) => {
    const deleted = await alertRulesRepository.deleteAlertRule(db, id);
    if (!deleted) {
      throw new NotFoundError("Alert rule not found");
    }
    await recordRuleChange(db, userId, "deleted", deleted);
  });
}
