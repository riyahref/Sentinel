import { Request, Response } from "express";
import * as checksService from "../services/checksService";

export async function getChecksForService(req: Request, res: Response): Promise<void> {
  const { serviceId } = req.params;
  const range = req.query.range as string | undefined;
  const checks = await checksService.getChecksForService(serviceId, range);
  res.json(checks);
}
