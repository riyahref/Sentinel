/**
 * Lists stored alert rules that the current limits would reject. Changes nothing by default.
 *
 *   node dist/scripts/checkAlertRules.js            list only
 *   node dist/scripts/checkAlertRules.js --apply    also disable the rules the worker can't evaluate
 */
import dotenv from "dotenv";
import path from "path";
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

import { createAlertRuleSchema, readStoredRuleCondition } from "@sentinel/shared";
import { pool } from "../config/db";
import { redis } from "../config/redis";
import * as alertRulesRepository from "../repositories/alertRulesRepository";
import { updateAlertRule } from "../services/alertRulesService";

export interface RuleProblem {
  id: string;
  service: string;
  type: string;
  config: unknown;
  enabled: boolean;
  /** Unusable rules are skipped by the worker. The others still run, but can't be saved again unchanged. */
  usable: boolean;
}

export async function findProblemRules(): Promise<RuleProblem[]> {
  const rules = await alertRulesRepository.listAlertRulesWithServiceName();
  return rules
    .filter((rule) => !createAlertRuleSchema.safeParse({ type: rule.type, config: rule.config }).success)
    .map(({ id, service_name, type, config, enabled }) => ({
      id,
      service: service_name,
      type,
      config,
      enabled,
      usable: readStoredRuleCondition(type, config) !== null,
    }));
}

/** Returns the rules it disabled. Rules that still run are left alone, because disabling them would silence real alerts. */
export async function disableUnusableRules(problems: RuleProblem[]): Promise<RuleProblem[]> {
  const targets = problems.filter((rule) => !rule.usable && rule.enabled);
  for (const { id } of targets) {
    await updateAlertRule(null, id, { enabled: false });
  }
  return targets;
}

async function main() {
  const problems = await findProblemRules();
  if (problems.length === 0) {
    console.log("Every stored alert rule is valid.");
    return;
  }
  for (const rule of problems) {
    const state = rule.usable ? "still runs, but is outside the current limits" : "SKIPPED by the worker";
    console.log(`${rule.id}  ${rule.service}  ${rule.type}  ${JSON.stringify(rule.config)}  enabled=${rule.enabled}  ${state}`);
  }
  console.log("\nDisabling a rule resolves its open incident.");
  if (process.argv.includes("--apply")) {
    const disabled = await disableUnusableRules(problems);
    console.log(`Disabled ${disabled.length} rule(s) that the worker can't evaluate.`);
  } else {
    console.log("Nothing was changed. Correct the rules through the API, or run again with --apply to disable the skipped ones.");
  }
}

if (require.main === module) {
  main()
    .then(() => {
      redis.disconnect();
      return pool.end();
    })
    .catch((error) => {
      console.error(`Failed: ${error.message}`);
      process.exit(1);
    });
}
