import {
  AlertRuleType,
  CreateAlertRuleInput,
  UpdateAlertRuleInput,
  alertRuleConfigSchemas,
} from "@sentinel/shared";
import { Resolution, resolveIncident } from "@sentinel/platform";
import { Queryable, withTransaction } from "../db/transaction";
import { recordAudit } from "../repositories/auditRepository";
import * as alertRulesRepository from "../repositories/alertRulesRepository";
import { AlertRuleRow } from "../repositories/alertRulesRepository";
import { findOpenIncidentOfRule } from "../repositories/incidentsRepository";
import { lockService } from "../repositories/servicesRepository";
import { publishIncidentChange } from "./liveEvents";
import { NotFoundError, ValidationError } from "../utils/errors";

function recordRuleChange(db: Queryable, userId: string | null, action: string, rule: AlertRuleRow): Promise<void> {
  return recordAudit(db, {
    userId,
    action: `alert_rule.${action}`,
    targetType: "alert_rule",
    targetId: rule.id,
    detail: { serviceId: rule.service_id, type: rule.type, config: rule.config, enabled: rule.enabled, recoveryCount: rule.recovery_count },
  });
}

/**
 * Every change to a rule takes the lock on its service first, which is the lock an evaluation holds.
 * Otherwise a worker could open an incident for a rule that is being switched off, and nothing would
 * ever resolve it.
 */
async function lockRule(db: Queryable, id: string): Promise<AlertRuleRow> {
  const found = await alertRulesRepository.getAlertRuleById(id, db);
  if (found) {
    await lockService(db, found.service_id);
  }
  // Read again, because it may have changed while this waited for the lock.
  const rule = found && (await alertRulesRepository.getAlertRuleById(id, db));
  if (!rule) {
    throw new NotFoundError("Alert rule not found");
  }
  return rule;
}

/** Returns the incident it resolved. */
async function closeIncidentOfRule(db: Queryable, userId: string | null, ruleId: string, resolution: Resolution): Promise<string | null> {
  const incidentId = await findOpenIncidentOfRule(db, ruleId);
  if (!incidentId) return null;
  const actor = userId ? ({ type: "user", id: userId } as const) : ({ type: "system" } as const);
  return (await resolveIncident(db, incidentId, resolution, actor)) ? incidentId : null;
}

function publishResolved(incidentId: string | null, { service_id: serviceId }: AlertRuleRow): void {
  if (incidentId) {
    publishIncidentChange({ incidentId, serviceId, status: "resolved" });
  }
}

export function createAlertRule(userId: string, serviceId: string, input: CreateAlertRuleInput) {
  return withTransaction(async (db) => {
    if (!(await lockService(db, serviceId))) {
      throw new NotFoundError("Service not found");
    }
    const rule = await alertRulesRepository.createAlertRule(db, serviceId, input);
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
 * switched on or off. `userId` is null for a maintenance script.
 */
export async function updateAlertRule(userId: string | null, id: string, input: UpdateAlertRuleInput) {
  const { rule, resolved } = await withTransaction(async (db) => {
    const current = await lockRule(db, id);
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

    const updated = await alertRulesRepository.updateAlertRule(db, id, changes);
    const incidentId = updated.enabled ? null : await closeIncidentOfRule(db, userId, id, "rule_disabled");
    await recordRuleChange(db, userId, "updated", updated);
    return { rule: updated, resolved: incidentId };
  });
  publishResolved(resolved, rule);
  return rule;
}

/** Archives the rule, so its incidents stay. */
export async function deleteAlertRule(userId: string, id: string): Promise<void> {
  const { rule, resolved } = await withTransaction(async (db) => {
    await lockRule(db, id);
    const incidentId = await closeIncidentOfRule(db, userId, id, "rule_archived");
    const archived = await alertRulesRepository.archiveAlertRule(db, id);
    await recordRuleChange(db, userId, "deleted", archived);
    return { rule: archived, resolved: incidentId };
  });
  publishResolved(resolved, rule);
}
