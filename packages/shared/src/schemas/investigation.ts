import { z } from "zod";
import { alertRuleTypeSchema } from "./alertRule";
import { cursorSchema, pageSchema } from "./paging";

/** What a cause can be. There is no "traffic spike": the SDK reports errors only, so traffic is invisible. */
export const CAUSE_CATEGORIES = [
  "bad_deploy",
  "dependency_outage",
  "database",
  "resource_exhaustion",
  "config_or_credentials",
  "network_or_dns",
  "application_bug",
  "insufficient_evidence",
] as const;
export type CauseCategory = (typeof CAUSE_CATEGORIES)[number];

const MAX_CLOCK_LEAD_MS = 5 * 60 * 1000;

// Postgres can't store a zero byte.
const text = (max: number) => z.string().trim().min(1).max(max).refine((value) => !value.includes("\0"), "Must not hold a zero byte");

export const createDeploySchema = z.object({
  version: text(100),
  commitSha: z.string().trim().regex(/^[0-9a-f]{7,64}$/i, "Must be a commit ID").nullish(),
  summary: text(500).nullish(),
  deployedAt: z.iso
    .datetime({ offset: true })
    .refine((time) => Date.parse(time) <= Date.now() + MAX_CLOCK_LEAD_MS, "Can't be more than 5 minutes in the future")
    .default(() => new Date().toISOString()),
});
export type CreateDeployInput = z.infer<typeof createDeploySchema>;

const uniqueIds = (max: number) =>
  z.array(z.guid().toLowerCase()).max(max).refine((ids) => new Set(ids).size === ids.length, "Each ID can be given once");

export const setDependenciesSchema = z.object({ dependsOn: uniqueIds(20) });

export const createRunbookSchema = z.object({
  title: text(200),
  bodyMd: text(50_000),
  ruleTypes: z.array(alertRuleTypeSchema).max(alertRuleTypeSchema.options.length).default([]).transform((types) => [...new Set(types)]),
  serviceIds: uniqueIds(100).default([]),
});
export type RunbookInput = z.infer<typeof createRunbookSchema>;

/** `version` is the one the change was based on. */
export const updateRunbookSchema = createRunbookSchema.extend({ version: z.number().int().positive() });
export type UpdateRunbookInput = z.infer<typeof updateRunbookSchema>;

export const listRunbooksSchema = pageSchema
  .extend({ q: z.string().trim().min(1).max(200).optional(), before: cursorSchema.optional() })
  .refine(({ q, before }) => q === undefined || before === undefined, "Search results have no pages");
export type ListRunbooksInput = z.infer<typeof listRunbooksSchema>;

export const confirmCauseSchema = z.object({ category: z.enum(CAUSE_CATEGORIES), cause: text(1000) });
export type ConfirmCauseInput = z.infer<typeof confirmCauseSchema>;
