import { Request, Response } from "express";
import { z } from "zod";
import { ValidationError } from "../utils/errors";

export function parseQuery<T>(schema: z.ZodType<T>, req: Request): T {
  const query = schema.safeParse(req.query);
  if (!query.success) {
    throw new ValidationError("Invalid query", z.flattenError(query.error));
  }
  return query.data;
}

export function sendPage(res: Response, { rows, nextCursor }: { rows: unknown[]; nextCursor: string | null }): void {
  if (nextCursor) {
    res.set("X-Next-Cursor", nextCursor);
  }
  res.json(rows);
}
