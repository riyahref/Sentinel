import { StoredRuleCondition, readStoredRuleCondition } from "@sentinel/shared";
import {
  Queryable, describeError, isTransientDatabaseError, openIncident, resolveIncident, withTransaction,
} from "@sentinel/platform";
import { pool } from "../config/db";
import { logger } from "../config/logger";
import * as repo from "../repositories/alertRulesRepository";
import { RuleState, advanceRecovery, assessConsecutiveFailures, assessLatency, evaluateErrorRateThreshold } from "../rules";

/** Error rules are also evaluated by the maintenance loop, which runs this often. */
const ERROR_RULE_GAP_MS = 30_000;

export interface IncidentChange {
  incidentId: string;
  serviceId: string;
  status: "open" | "resolved";
}

interface Assessment {
  state: RuleState;
  /** Time of the newest check it is based on. Null when there is none. */
  at: Date | null;
}

async function assess(db: Queryable, serviceId: string, condition: StoredRuleCondition): Promise<Assessment> {
  switch (condition.type) {
    case "consecutive_failures": {
      const checks = await repo.getRecentChecksForService(db, serviceId, condition.count);
      return { state: assessConsecutiveFailures(checks, condition), at: checks[0]?.checkedAt ?? null };
    }
    case "latency_p95_threshold": {
      const checks = await repo.getRecentSuccessesForService(db, serviceId, condition.sampleWindow);
      return { state: assessLatency(checks, condition), at: checks[0]?.checkedAt ?? null };
    }
    case "error_rate_threshold": {
      const { windowSeconds, maxErrors } = condition;
      const errors = await repo.getRecentErrorsForService(db, serviceId, windowSeconds, maxErrors + 1);
      return { state: evaluateErrorRateThreshold(errors, condition) ? "breached" : "healthy", at: new Date() };
    }
  }
}

async function evaluateRule(db: Queryable, rule: repo.AlertRuleRow, service: repo.ServiceRow): Promise<IncidentChange | null> {
  const condition = readStoredRuleCondition(rule.type, rule.config);
  if (!condition) {
    logger.warn({ ruleId: rule.id, serviceId: service.id, type: rule.type }, "Skipping alert rule with an unusable type or config");
    return null;
  }
  const { state, at } = await assess(db, service.id, condition);
  const open = await repo.getOpenIncident(db, rule.id);

  if (!open) {
    if (state !== "breached") return null;
    const incidentId = await openIncident(db, {
      serviceId: service.id,
      ruleId: rule.id,
      summary: `Service '${service.name}' breached rule '${rule.type}' (${JSON.stringify(rule.config)})`,
      rule: { type: rule.type, config: rule.config, recoveryCount: rule.recovery_count },
      evaluatedAt: at,
    });
    return incidentId ? { incidentId, serviceId: service.id, status: "open" } : null;
  }

  const progress = at && advanceRecovery(open, state, at, rule.type === "error_rate_threshold" ? ERROR_RULE_GAP_MS : 0);
  if (!progress) return null;
  await repo.saveRecoveryProgress(db, open.id, progress);
  if (progress.healthy_streak >= rule.recovery_count && (await resolveIncident(db, open.id, "recovered"))) {
    return { incidentId: open.id, serviceId: service.id, status: "resolved" };
  }
  return null;
}

/** Expects the lock on the service. A failing rule is undone alone, so the others still alert. */
export async function evaluateRules(db: Queryable, service: repo.ServiceRow): Promise<IncidentChange[]> {
  const changes: IncidentChange[] = [];
  for (const rule of await repo.getEnabledAlertRulesForService(db, service.id)) {
    await db.query("SAVEPOINT rule");
    try {
      const change = await evaluateRule(db, rule, service);
      await db.query("RELEASE SAVEPOINT rule");
      if (change) {
        changes.push(change);
        logger.info({ ...change, ruleId: rule.id }, "Incident changed");
      }
    } catch (error) {
      // The whole transaction has to be repeated.
      if (isTransientDatabaseError(error)) throw error;
      await db.query("ROLLBACK TO SAVEPOINT rule");
      logger.error({ error: describeError(error), serviceId: service.id, ruleId: rule.id }, "Error while evaluating an alert rule");
    }
  }
  return changes;
}

/** For triggers other than a check. */
export async function evaluateRulesForService(serviceId: string): Promise<IncidentChange[]> {
  return withTransaction(pool, async (db) => {
    const service = await repo.lockService(db, serviceId);
    return service ? evaluateRules(db, service) : [];
  });
}
