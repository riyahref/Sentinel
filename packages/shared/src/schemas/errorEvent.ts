import { z } from "zod";

const CUT_MARK = " … [cut]";

/**
 * Error text comes from outside. Too long is no reason to lose the error, so it is cut and marked.
 * Postgres can't store a zero byte.
 */
export function cutText(text: string, maxLength: number): string {
  const storable = text.replace(/\0/g, "\uFFFD");
  return storable.length <= maxLength ? storable : storable.slice(0, maxLength - CUT_MARK.length) + CUT_MARK;
}

export const ERROR_TEXT_LIMITS = { message: 2000, stackTrace: 32_000, route: 2048, release: 64, errorType: 128 } as const;

const cutTo = (field: keyof typeof ERROR_TEXT_LIMITS) => (text: string) => cutText(text, ERROR_TEXT_LIMITS[field]);

/** Clients from before these fields existed could send anything under their names, so a wrong type is ignored. */
const newField = (field: "release" | "errorType") =>
  z
    .string()
    .trim()
    .transform((text) => cutTo(field)(text) || null)
    .nullish()
    .catch(null);

export const errorEventSchema = z.object({
  occurredAt: z
    .string()
    .datetime({ message: "occurredAt must be a valid ISO 8601 UTC date string" })
    .optional()
    .default(() => new Date().toISOString()),
  route: z.string().trim().transform(cutTo("route")).nullable().optional(),
  message: z.string().trim().min(1, "Message is required").transform(cutTo("message")),
  stackTrace: z.string().trim().transform(cutTo("stackTrace")).nullable().optional(),
  release: newField("release"),
  errorType: newField("errorType"),
});

export type ErrorEventInput = z.infer<typeof errorEventSchema>;
