import { z } from "zod";

export const createServiceSchema = z.object({
  name: z.string().trim().min(1, "Name is required"),
  url: z.string().url("URL must be a valid URL"),
  checkIntervalSeconds: z.number().int().positive().optional().default(30),
  expectedStatusCode: z.number().int().positive().optional().default(200),
  timeoutMs: z.number().int().positive().optional().default(5000),
});

export type CreateServiceInput = z.infer<typeof createServiceSchema>;
