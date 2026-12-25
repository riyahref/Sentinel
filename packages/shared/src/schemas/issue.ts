import { z } from "zod";

export const ISSUE_STATUSES = ["open", "resolved", "ignored"] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];

/** A time with microseconds and an ID: the last row of the previous page. Callers treat it as opaque. */
const cursorSchema = z
  .string()
  .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z_[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, "Unknown cursor");

export const listIssuesSchema = z
  .object({
    status: z.enum(ISSUE_STATUSES).optional(),
    sort: z.enum(["recent", "priority"]).default("recent"),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    before: cursorSchema.optional(),
  })
  .refine(({ sort, before }) => sort === "recent" || before === undefined, "Only the most recent issues have pages")
  // The score changes with time, so priority has no pages, only a top 100.
  .transform((query) => ({ ...query, limit: query.limit ?? (query.sort === "priority" ? 100 : 50) }));

export type ListIssuesInput = z.infer<typeof listIssuesSchema>;

export const listIssueEventsSchema = z.object({
  /** Lower than elsewhere, because each event can hold 32,000 characters. */
  limit: z.coerce.number().int().min(1).max(50).default(20),
  before: cursorSchema.optional(),
});

export type ListIssueEventsInput = z.infer<typeof listIssueEventsSchema>;

export const updateIssueSchema = z.object({ status: z.enum(ISSUE_STATUSES) });
