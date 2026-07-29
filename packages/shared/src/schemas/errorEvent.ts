import { z } from "zod";

export const errorEventSchema = z.object({
  occurredAt: z
    .string()
    .datetime({ message: "occurredAt must be a valid ISO 8601 UTC date string" })
    .optional()
    .default(() => new Date().toISOString()),
  route: z.string().trim().nullable().optional(),
  message: z.string().trim().min(1, "Message is required"),
  stackTrace: z.string().trim().nullable().optional(),
});

export type ErrorEventInput = z.infer<typeof errorEventSchema>;
