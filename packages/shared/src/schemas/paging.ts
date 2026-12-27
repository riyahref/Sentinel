import { z } from "zod";

/** A time with microseconds and an ID: the last row of the previous page. Callers treat it as opaque. */
export const cursorSchema = z
  .string()
  .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z_[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, "Unknown cursor");

export const pageSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  before: cursorSchema.optional(),
});

export type PageInput = z.infer<typeof pageSchema>;
